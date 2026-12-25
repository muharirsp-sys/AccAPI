/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) keluhan pelanggan. SKEMA SEKALI-PAKAI (LIKE public.* + 0060 + 0071; DROP di akhir), route ASLI, sesi Better Auth dipalsukan.
 * Yang dijaga: satu isian = satu keluhan = satu kasus, transaksi dikunci per toko dan divisi, urutan putusan, yang melaksanakan bukan yang menjawab, belum beres = dibuka lagi,
 * kasus tertutup bersama keluhannya, izin kasus saja tidak membuka toko, jawaban toko hanya dari yang bertemu tokonya, dan keluhan pelayanan Sales tidak terbaca Sales lain. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_keluhan_${randomUUID().slice(0, 8)}`;
const TABEL = ["user", "user_group", "group_permission", "branch", "customer", "accurate_employee", "sales_profile", "jks_master", "sales_invoice", "sales_return", "srb", "ao_control_daily", "kunjungan_luar_rute", "pengganti_kunjungan", "toko_grup", "kalender_kerja", "kontrol_audit_log"];
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/keluhan/route.ts"), foto: typeof import("../../app/api/keluhan/foto/route.ts"), kasus: typeof import("../kasus/db.ts"), sumber: typeof import("../kasus/sumber.ts");
let sesi: { id: string; name: string; role: string } | null = null;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
        for (const { k } of (await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t])).rows) await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 3 });
    await pool.query(await readFile(new URL("../../db/migrations/0060_kasus.sql", import.meta.url), "utf8"));
    const ddl = await readFile(new URL("../../db/migrations/0071_keluhan.sql", import.meta.url), "utf8");
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "keluhan")!;
    assert.equal((await pool.query(m.sudahAda)).rowCount, 0); await pool.query(ddl); await pool.query(ddl); // idempoten
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1);
    const rapi = (s: string) => s.slice(s.indexOf("SET lock_timeout")).replace(/\s+/g, " ").trim();
    assert.equal(rapi(m.sql), rapi(ddl), "entri migrate-pg sama dengan berkas 0071");
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'DIVISI A', false, false), (2, 'DIVISI B', false, false)`);
    await q(`INSERT INTO customer (id, "customerNo", name, branch_id, branch_name) VALUES (1, 'C-1-A', 'TOKO SATU', 1, 'DIVISI A'), (2, 'C-1-B', 'TOKO SATU', 2, 'DIVISI B'), (3, 'C-2-A', 'TOKO DUA', 1, 'DIVISI A')`);
    await q(`INSERT INTO sales_invoice (id, number, customer_no, trans_date, total_amount, cabang_faktur) VALUES (1, 'INV-A1', 'C-1-A', to_char(now(), 'DD/MM/YYYY'), 1000, 'DIVISI A'), (2, 'INV-B1', 'C-1-B', to_char(now(), 'DD/MM/YYYY'), 2000, 'DIVISI B'),
        (3, 'INV-SILANG', 'C-1-A', to_char(now(), 'DD/MM/YYYY'), 3000, 'DIVISI B'), (4, 'INV-LAMA', 'C-1-A', '01/01/2020', 4000, 'DIVISI A'), (5, 'INV-A2', 'C-2-A', to_char(now(), 'DD/MM/YYYY'), 5000, 'DIVISI A')`);
    await q(`INSERT INTO srb (nomor, customer_no, principle, dibuat_pada) VALUES ('SRB-A', 'C-1-A', 'DIVISI A', now()), ('SRB-B', 'C-1-A', 'DIVISI B', now())`);
    await q(`INSERT INTO accurate_employee (id, number, name, salesman, suspended, branch_id) VALUES (1, 'S-A', 'SALES A', true, false, 1), (2, 'S-B', 'SALES B', true, false, 2), (3, 'S-A2', 'SALES A2', true, false, 1)`);
    await q(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, accurate_linked) VALUES ('p1', 'sa', 'S-A', 'SALES A', true), ('p2', 'sb', 'S-B', 'SALES B', true), ('p3', 'sa2', 'S-A2', 'SALES A2', true)`);
    await q(`INSERT INTO ao_control_daily (id, sales_code, cust_code, principle, date, status) VALUES ('ao1', 'S-A', 'C-1-A', 'DIVISI A', $1, 'not_visited')`, [HARI]);
    for (const [id, ...izin] of [["sa", "form_kontrol.view", "form_kontrol.submit"], ["sa2", "form_kontrol.view", "form_kontrol.submit"], ["sb", "form_kontrol.view", "form_kontrol.submit"], ["dis", "kasus.distribusi"], ["dis2", "kasus.distribusi"], ["spv", "kasus.sales"], ["ord", "kasus.order"], ["bos", "kasus.atur"], ["bd", "pelanggan.lihat", "pelanggan.semua_divisi"], ["dc", "kasus.distribusi", "pelanggan.lihat", "pelanggan.semua_divisi"], ["kosong", "dashboard.view"]]) {
        await q(`INSERT INTO "user" (id, name, email, role) VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff')`, [id]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [id]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [id, k]);
    }
    Object.assign(process.env, { DATABASE_URL: u.toString(), NODE_ENV: "development" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    rute = await import("../../app/api/keluhan/route.ts"); foto = await import("../../app/api/keluhan/foto/route.ts"); kasus = await import("../kasus/db.ts"); sumber = await import("../kasus/sumber.ts");
});
after(async () => { if (!PG_URL) return; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });
beforeEach(async () => { if (PG_URL) await pool.query(`BEGIN; SET LOCAL session_replication_role = replica; TRUNCATE keluhan, keluhan_event, kasus, kasus_dokumen, kasus_event, kasus_bantuan, kasus_petugas RESTART IDENTITY; COMMIT`); });

const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
type J = Record<string, unknown> & { kode: number };
const sebagai = async (id: string | null) => { sesi = id ? { id, name: id.toUpperCase(), role: "staff" } : null; };
const get = async (id: string | null, kueri = ""): Promise<J> => { await sebagai(id); const r = await rute.GET(new Request(`http://app.test/api/keluhan${kueri}`)); return { ...await r.json(), kode: r.status }; };
const post = async (id: string | null, b: object): Promise<J> => { await sebagai(id); const r = await rute.POST(new Request("http://app.test/api/keluhan", { method: "POST", body: JSON.stringify(b) })); return { ...await r.json(), kode: r.status }; };
const KUNJUNGAN = { salesCode: "S-A", custCode: "C-1-A", principle: "DIVISI A", date: HARI };
const isi = (x: object = {}) => ({ id: randomUUID(), jenis: "barang_kurang", uraian: "Kurang dua karton dari nota", sumber: "telepon", notaUsulan: "", fotoUrl: "", ...x });
const lapor = async (x: object = {}, siapa = "sa") => { const b = isi(x), h = await post(siapa, siapa === "sa" ? { baru: b, kunjungan: KUNJUNGAN } : { baru: b, no: "C-1-A" }); assert.equal(h.kode, 200, JSON.stringify(h)); return b.id; };
const aksi = (siapa: string, id: string, a: string, x: object = {}) => post(siapa, { id, aksi: a, isi: "keterangan uji", ...x });
const kasusDari = async (id: string) => (await q("SELECT * FROM kasus WHERE jenis = 'keluhan' AND kunci = $1", [id]))[0];
const ambil = async (siapa: string, id: string) => { const h = await kasus.tindakKasus(Number((await kasusDari(id)).id), "ambil", {}, { id: siapa, nama: siapa.toUpperCase(), punya: (k) => k === "kasus.distribusi" || k === "kasus.sales" }); assert.ok(!("galat" in h), JSON.stringify(h)); };
const daftar = async (siapa: string, kueri = "") => ((await get(siapa, kueri)).rows as { id: string; untuk: string | null }[]);

test("PG keluhan: dicatat saat kunjungan, menjadi satu kasus di bagiannya; kirim ulang tidak menggandakan", { skip }, async () => {
    const b = isi({ notaUsulan: "INV-A1" }), kirim = () => post("sa", { baru: b, kunjungan: KUNJUNGAN });
    const [h1, h2] = await Promise.all([kirim(), kirim()]);
    assert.deepEqual([h1.kode, h2.kode, h1.nomor, h2.nomor], [200, 200, `KL-${HARI.slice(0, 4)}-00001`, `KL-${HARI.slice(0, 4)}-00001`]);
    assert.deepEqual((await q("SELECT count(*)::int n, (SELECT count(*)::int FROM keluhan_event) e, (SELECT count(*)::int FROM kasus) k FROM keluhan"))[0], { n: 1, e: 1, k: 1 });
    const k = await kasusDari(b.id);
    assert.deepEqual([k.divisi, k.judul, k.principal, k.status, k.prioritas], ["distribusi", "Barang kurang: TOKO SATU", "DIVISI A", "terbuka", "normal"]);
    assert.equal((await post("sa", { baru: { ...b, uraian: "Isi lain yang berbeda" }, kunjungan: KUNJUNGAN })).kode, 409, "id sama, isi lain");
    assert.equal((await post("sa2", { baru: isi(), kunjungan: KUNJUNGAN })).kode, 403, "rute Sales lain");
    assert.equal((await post("sa", { baru: isi(), kunjungan: { ...KUNJUNGAN, custCode: "C-2-A" } })).kode, 409, "toko di luar rute hari itu");
    for (const nota of ["INV-B1", "INV-SILANG", "INV-A2"]) assert.equal((await post("sa", { baru: isi({ notaUsulan: nota }), kunjungan: KUNJUNGAN })).kode, 400, `${nota} bukan nota toko ini di divisi ini`);
    assert.equal((await post("sa", { baru: isi({ fotoUrl: "/api/uploads/form-kontrol/tidak-ada.jpg" }), kunjungan: KUNJUNGAN })).kode, 400);
});

test("PG keluhan: kantor mencatat; toko dan transaksinya dikunci per divisi", { skip }, async () => {
    assert.deepEqual([(await get("bd", "?cari=TOKO")).rows instanceof Array, (await get("bd")).bisaCatat, (await get("dis")).bisaCatat], [true, true, false]);
    const t = await get("bd", "?toko=C-1-A");
    assert.deepEqual([(t.toko as { divisi: string }).divisi, (t.transaksi as { nomor: string }[]).map((x) => x.nomor).sort()], ["DIVISI A", ["INV-A1", "SRB-A"]]);
    // Sales mencatat dari kunjungannya; izin kasus saja tidak membuka toko atau retur divisi mana pun.
    for (const siapa of ["sa", "dis", "bos"]) for (const no of ["C-1-A", "C-1-B"]) assert.deepEqual([(await get(siapa, `?toko=${no}`)).kode, (await post(siapa, { baru: isi(), no })).kode], [404, 404], `${siapa} ${no}`);
    assert.equal((await post("bd", { baru: isi({ sumber: "kunjungan" }), no: "C-1-A" })).kode, 400);
    await lapor({}, "bd");
    assert.deepEqual([(await get("kosong")).kode, (await get(null)).kode, (await post("kosong", { baru: isi(), no: "C-1-A" })).kode], [403, 401, 403]);
});

test("PG keluhan: pastikan, putuskan, laksanakan, dijawab orang lain; kasusnya ikut selesai", { skip }, async () => {
    const id = await lapor();
    assert.equal((await aksi("dis", id, "putuskan", { hasil: "dipenuhi" })).kode, 403, "belum diambil");
    await ambil("dis", id);
    assert.equal((await aksi("dis", id, "putuskan", { hasil: "dipenuhi" })).kode, 409, "transaksinya belum dipastikan");
    for (const [jenis, no] of [["faktur", "INV-SILANG"], ["faktur", "SRB-A"], ["retur", "SRB-B"], ["faktur", ""], ["lain", "INV-A1"]]) assert.equal((await aksi("dis", id, "pastikan", { dokumenJenis: jenis, dokumenNo: no })).kode, 400, `${jenis} ${no}`);
    assert.equal((await aksi("dis", id, "pastikan", { dokumenJenis: "faktur", dokumenNo: "INV-LAMA", isi: "" })).kode, 200, "nota lama tetap bisa dipastikan");
    assert.equal((await aksi("dis2", id, "putuskan", { hasil: "dipenuhi" })).kode, 403, "bukan penanggung jawabnya");
    assert.equal((await aksi("dis", id, "putuskan", { hasil: "entah" })).kode, 400); assert.equal((await aksi("dis", id, "putuskan", { hasil: "dipenuhi", isi: "ya" })).kode, 400);
    assert.equal((await aksi("dis", id, "laksanakan")).kode, 409);
    assert.equal((await aksi("dis", id, "putuskan", { hasil: "sebagian" })).kode, 200); assert.equal((await aksi("sa", id, "batalkan")).kode, 409, "sudah diputuskan");
    assert.equal((await aksi("dis", id, "laksanakan")).kode, 200);
    assert.equal((await aksi("dis", id, "konfirmasi", { beres: true })).kode, 403, "yang melaksanakan tidak menjawab untuk toko");
    assert.deepEqual([(await daftar("sa"))[0].untuk, (await daftar("dis"))[0].untuk], ["jawab", null]);
    assert.equal((await aksi("sa", id, "konfirmasi")).kode, 400, "beres atau belum harus dipilih");
    // Belum beres: diperiksa lagi, kasusnya tetap terbuka pada orang yang sama, keputusan lama tinggal di riwayat.
    assert.deepEqual((await aksi("sa", id, "konfirmasi", { beres: false })).status, "diterima");
    const [k] = await q("SELECT putaran, hasil, keputusan, pelaksanaan, dokumen_no FROM keluhan");
    assert.deepEqual([k, (await kasusDari(id)).status, (await kasusDari(id)).pic_id], [{ putaran: 2, hasil: null, keputusan: "", pelaksanaan: "", dokumen_no: "INV-LAMA" }, "dikerjakan", "dis"]);
    await aksi("dis", id, "putuskan", { hasil: "dipenuhi" }); await aksi("dis", id, "laksanakan"); assert.equal((await aksi("sa", id, "konfirmasi", { beres: true })).status, "selesai");
    assert.equal((await kasusDari(id)).status, "selesai");
    assert.deepEqual((await q("SELECT aksi FROM keluhan_event ORDER BY id")).map((x) => x.aksi), ["dibuat", "pastikan", "putuskan", "laksanakan", "belum_beres", "putuskan", "laksanakan", "beres"]);
    assert.equal((await aksi("bos", id, "putuskan", { hasil: "dipenuhi" })).kode, 409); assert.equal((await aksi("sa", id, "catatan")).kode, 200);
    assert.deepEqual([(await daftar("sa")).length, (await daftar("sa", "?selesai=1")).length], [0, 1]);
    await assert.rejects(q("UPDATE keluhan_event SET isi = 'x'"), /append|hanya|tidak/i, "riwayat tidak bisa diubah");
});

test("PG keluhan: siapa yang melihat; keluhan pelayanan Sales tertutup bagi Sales lain dan layar toko", { skip }, async () => {
    const biasa = await lapor({}, "bd"), sales = await lapor({ jenis: "pelayanan_sales", uraian: "Sales jarang datang ke toko" }, "bd");
    const lihat = async (s: string) => (await daftar(s)).map((x) => (x.id === biasa ? "biasa" : x.id === sales ? "sales" : "lain")).sort();
    assert.deepEqual([await lihat("sa"), await lihat("sb"), await lihat("dis"), await lihat("spv"), await lihat("ord"), await lihat("bos"), await lihat("bd")], [[], [], ["biasa"], ["sales"], [], ["biasa", "sales"], ["biasa", "sales"]]);
    assert.deepEqual([(await get("sa", `?id=${sales}`)).kode, (await aksi("sa", sales, "catatan")).kode, (await get("spv", `?id=${sales}`)).kode], [404, 404, 200]);
    const kunjungan = `?${new URLSearchParams(KUNJUNGAN)}`;
    assert.deepEqual([(await daftar("sa", kunjungan)).map((x) => x.id), (await get("sb", kunjungan)).kode], [[biasa], 403]);
    assert.equal((await get("sa", `?${new URLSearchParams({ ...KUNJUNGAN, custCode: "C-2-A" })}`)).kode, 409, "toko di luar rute hari itu");
    // Bagian yang dimintai bantuan ikut membaca.
    await ambil("dis", biasa); await kasus.tindakKasus(Number((await kasusDari(biasa)).id), "minta_bantuan", { divisi: "order", catatan: "cek harga nota" }, { id: "dis", nama: "DIS", punya: (k) => k === "kasus.distribusi" });
    assert.deepEqual(await lihat("ord"), ["biasa"]);
    await sebagai("sa"); assert.equal((await foto.GET(new Request(`http://app.test/api/keluhan/foto?id=${sales}`))).status, 404);
});

test("PG keluhan: jawaban toko hanya dari pencatat, bagian yang menangani, atau yang mengunjungi toko itu", { skip }, async () => {
    const siap = async (no: string) => { const b = isi(), h = await post("dc", { baru: b, no }); assert.equal(h.kode, 200, JSON.stringify(h)); await ambil("dis", b.id); for (const [a, x] of [["pastikan", { dokumenJenis: "tanpa" }], ["putuskan", { hasil: "dipenuhi" }], ["laksanakan", {}]] as const) assert.equal((await aksi("dis", b.id, a, x)).kode, 200, a); return b.id; };
    const id = await siap("C-1-A"), lain = await siap("C-2-A"), jawab = (siapa: string, x: string, kunjungan?: object) => aksi(siapa, x, "konfirmasi", { beres: true, kunjungan });
    assert.deepEqual([(await jawab("sa2", id)).kode, (await jawab("sa2", id, KUNJUNGAN)).kode, (await jawab("sa", id)).kode, (await jawab("bd", id)).kode], [404, 403, 404, 403], "rute lain, kunjungan milik orang lain, tanpa kunjungan, pembaca saja");
    assert.deepEqual([(await jawab("sa", lain, KUNJUNGAN)).kode, (await jawab("sa", lain, { ...KUNJUNGAN, custCode: "C-2-A" })).kode], [404, 409], "kunjungan toko ini tidak membuka keluhan toko lain");
    await q("INSERT INTO pengganti_kunjungan (id, sales_code, petugas_id, dari, sampai) VALUES (1, 'S-A', 'sa2', $1, $1)", [HARI]);
    assert.equal((await jawab("sa2", id, KUNJUNGAN)).status, "selesai", "pengganti sementara di toko itu"); await q("DELETE FROM pengganti_kunjungan");
    assert.equal((await jawab("dis2", lain)).status, "selesai", "rekan sebagian yang tidak melaksanakan");
});

test("PG keluhan: dibatalkan pencatatnya sebelum diputuskan; kasus keluhan tidak bisa dikecualikan atau dijeda", { skip }, async () => {
    const id = await lapor(), k = await kasusDari(id), bos = { id: "bos", nama: "BOS", punya: (x: string) => x === "kasus.atur" };
    const h = await kasus.tindakKasus(Number(k.id), "kecualikan", { ref: "x", catatan: "alasan uji" }, bos); assert.ok("galat" in h && h.galat.status === 409);
    const j = await kasus.aturSapuan("keluhan", false, "alasan uji", bos); assert.ok("galat" in j && j.galat.status === 409);
    assert.equal((await sumber.SUMBER.keluhan(HARI)).masalah.length, 1);
    assert.equal((await aksi("dis", id, "batalkan")).kode, 403); assert.equal((await aksi("sa2", id, "batalkan")).kode, 404); assert.equal((await aksi("sa", id, "batalkan")).kode, 200);
    assert.deepEqual([(await kasusDari(id)).status, (await sumber.SUMBER.keluhan(HARI)).masalah.length], ["selesai", 0]);
});
