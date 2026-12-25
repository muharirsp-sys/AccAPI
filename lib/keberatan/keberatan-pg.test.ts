/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) materi jualan. SKEMA SEKALI-PAKAI (LIKE public.* + 0073; DROP di akhir), route ASLI, sesi Better Auth dipalsukan.
 * Yang dijaga: Sales hanya membaca materi principalnya yang sudah disahkan dan sedang berlaku, penulis tidak mengesahkan sendiri (juga di database), kirim ulang tidak menggandakan, dan pengganti mencabut yang lama. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_materi_${randomUUID().slice(0, 8)}`;
const TABEL = ["user", "user_group", "group_permission", "branch", "accurate_employee", "sales_profile", "jks_master", "pengganti_kunjungan", "kontrol_audit_log"];
type J = Record<string, unknown> & { kode: number; rows: Record<string, unknown>[]; error?: string };
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/materi-jualan/route.ts"), sales: typeof import("../../app/api/form-kontrol/keberatan/route.ts");
let sesi: { id: string; name: string; role: string } | null = null;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const hari = (n: number) => { const d = new Date(`${HARI}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const sebagai = (id: string | null) => { sesi = id ? { id, name: id.toUpperCase(), role: "staff" } : null; };
const bungkus = async (r: Response): Promise<J> => ({ ...await r.json(), kode: r.status });
const get = async (id: string | null, kueri = "") => { sebagai(id); return bungkus(await rute.GET(new Request(`http://app.test/api/materi-jualan${kueri}`))); };
const post = async (id: string | null, b: object) => { sebagai(id); return bungkus(await rute.POST(new Request("http://app.test/api/materi-jualan", { method: "POST", body: JSON.stringify(b) }))); };
const baca = async (id: string | null, principle = "DIVISI A", salesCode = "S-A") => { sebagai(id); return bungkus(await sales.GET(new Request(`http://app.test/api/form-kontrol/keberatan?${new URLSearchParams({ salesCode, principle, date: HARI })}`))); };
const materi = (x: object = {}) => ({ id: randomUUID(), principal: "DIVISI A", keberatan: ["mahal"], judul: "Isi lebih banyak", isi: "Satu bungkus isinya 90 gram menurut brosur.", sumber: "Brosur contoh", dari: HARI, sampai: "", ...x });
const putus = (id: string, oleh: string, aksi: string, semula: string, alasan = "") => post(oleh, { id, aksi, semula, alasan });

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
        for (const { k } of (await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t])).rows) await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const w = new URL(PG_URL); w.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: w.toString(), max: 3 });
    const ddl = await readFile(new URL("../../db/migrations/0073_materi_jualan.sql", import.meta.url), "utf8");
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "materi_jualan")!;
    await pool.query(ddl); await pool.query(ddl); // idempoten
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1);
    const rapi = (s: string) => s.slice(s.indexOf("SET lock_timeout")).replace(/\s+/g, " ").trim();
    assert.equal(rapi(m.sql), rapi(ddl), "entri migrate-pg sama dengan berkas 0073");
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'DIVISI A', false, false), (2, 'DIVISI B', false, false)`);
    await q(`INSERT INTO accurate_employee (id, number, name, salesman, suspended, branch_id) VALUES (1, 'S-A', 'SALES A', true, false, 1)`);
    await q(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, accurate_linked) VALUES ('p1', 'sa', 'S-A', 'SALES A', true)`);
    for (const [id, ...izin] of [["sa", "form_kontrol.view"], ["penulis", "materi_jualan.tulis", "materi_jualan.sahkan"], ["pengesah", "materi_jualan.sahkan"], ["lain", "order.view"]]) {
        await q(`INSERT INTO "user" (id, name, email, role) VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff')`, [id]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [id]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [id, k]);
    }
    Object.assign(process.env, { DATABASE_URL: w.toString(), NODE_ENV: "development" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    rute = await import("../../app/api/materi-jualan/route.ts"); sales = await import("../../app/api/form-kontrol/keberatan/route.ts");
});
after(async () => { if (!PG_URL) return; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });

test("Sales baru membacanya sesudah disahkan orang lain; kirim ulang tidak menggandakan", { skip }, async () => {
    const m = materi();
    assert.equal((await post("penulis", { baru: m })).kode, 200); assert.equal((await post("penulis", { baru: m })).kode, 200); assert.equal((await post("penulis", { baru: { ...m, isi: "Isi yang sudah diubah sesudah tersimpan." } })).kode, 409);
    assert.equal((await get("penulis")).rows.length, 1); assert.deepEqual((await baca("sa")).rows, []);
    assert.equal((await putus(m.id, "penulis", "sahkan", "menunggu")).kode, 403);
    await assert.rejects(q(`UPDATE materi_jualan SET status = 'berlaku', diputus_id = dibuat_id, diputus_nama = 'x', diputus_pada = now() WHERE id = $1`, [m.id]), /materi_jualan_putus/);
    assert.equal((await putus(m.id, "pengesah", "sahkan", "menunggu")).kode, 200); assert.equal((await putus(m.id, "pengesah", "tolak", "menunggu", "terlambat")).kode, 409);
    const [r] = (await baca("sa")).rows; assert.deepEqual([r.judul, r.keberatan, r.sampai], ["Isi lebih banyak", ["mahal"], null]); assert.equal("dibuatNama" in r, false);
    assert.deepEqual((await q(`SELECT action FROM kontrol_audit_log WHERE entity_id = $1 ORDER BY created_at, action`, [m.id])).map((x) => x.action).sort(), ["ditulis", "sahkan"]);
});
test("pengganti mencabut yang lama tepat saat disahkan", { skip }, async () => {
    const lama = (await get("pengesah")).rows.find((x) => x.status === "berlaku")!, m = materi({ judul: "Isi 100 gram", mengganti: lama.id });
    assert.equal((await post("penulis", { baru: { ...m, id: randomUUID(), principal: "DIVISI B" } })).kode, 409);
    assert.equal((await post("penulis", { baru: m })).kode, 200); assert.deepEqual((await baca("sa")).rows.map((x) => x.judul), ["Isi lebih banyak"]);
    assert.equal((await putus(m.id, "pengesah", "sahkan", "menunggu")).kode, 200); assert.deepEqual((await baca("sa")).rows.map((x) => x.judul), ["Isi 100 gram"]);
    const [x] = (await get("pengesah", "?lama=1")).rows; assert.deepEqual([x.id, x.status, x.alasan], [lama.id, "dicabut", "Diganti materi baru: Isi 100 gram"]);
});
test("dua pengganti untuk materi yang sama: hanya satu yang bisa berlaku, juga bila disahkan bersamaan; pengganti yang belum mulai atau sudah lewat ditahan", { skip }, async () => {
    const lama = (await get("pengesah")).rows.find((x) => x.status === "berlaku")!, r = [materi({ judul: "Pengganti satu", mengganti: lama.id }), materi({ judul: "Pengganti dua", mengganti: lama.id })];
    const nanti = materi({ judul: "Mulai besok", mengganti: lama.id, dari: hari(1) }), lewat = materi({ judul: "Sudah lewat", dari: hari(-9), sampai: hari(-1) });
    for (const m of [...r, nanti, lewat]) assert.equal((await post("penulis", { baru: m })).kode, 200);
    assert.equal((await putus(nanti.id, "pengesah", "sahkan", "menunggu")).kode, 409); assert.equal((await putus(lewat.id, "pengesah", "sahkan", "menunggu")).kode, 409);
    const h = await Promise.all(r.map((m) => putus(m.id, "pengesah", "sahkan", "menunggu")));
    assert.deepEqual(h.map((x) => x.kode).sort(), [200, 409]); const berlaku = (await baca("sa")).rows; assert.equal(berlaku.length, 1); assert.match(String(berlaku[0].judul), /^Pengganti/);
    for (const m of [...r, nanti, lewat]) await putus(m.id, "pengesah", "tolak", "menunggu", "Uji selesai");
});
test("belum mulai, sudah berakhir, dan principal lain tidak sampai ke Sales", { skip }, async () => {
    const besok = materi({ judul: "Mulai besok", dari: hari(1) }), kemarin = materi({ judul: "Sampai kemarin", dari: hari(-9), sampai: HARI }), b = materi({ judul: "Principal lain", principal: "DIVISI B" });
    for (const m of [besok, kemarin, b]) { assert.equal((await post("penulis", { baru: m })).kode, 200); assert.equal((await putus(m.id, "pengesah", "sahkan", "menunggu")).kode, 200); }
    await q(`UPDATE materi_jualan SET sampai = $2 WHERE id = $1`, [kemarin.id, hari(-1)]);
    const judul = (await baca("sa")).rows.map((x) => String(x.judul)); assert.equal(judul.length, 1); assert.match(judul[0], /^Pengganti/); assert.equal((await baca("sa", "DIVISI B")).kode, 403);
    assert.ok((await get("pengesah", "?lama=1")).rows.some((x) => x.id === kemarin.id && x.berakhir)); assert.ok(!(await get("pengesah")).rows.some((x) => x.id === kemarin.id));
});
test("izin: tanpa masuk 401, tanpa izin 403, pengesah tidak menulis, principal karangan ditolak", { skip }, async () => {
    assert.equal((await get(null)).kode, 401); assert.equal((await baca(null)).kode, 401); assert.equal((await get("lain")).kode, 403); assert.equal((await get("sa")).kode, 403); assert.equal((await baca("lain")).kode, 403);
    assert.equal((await post("pengesah", { baru: materi() })).kode, 403); assert.equal((await post("penulis", { baru: materi({ principal: "KARANGAN" }) })).kode, 400); assert.equal((await post("pengesah", { id: randomUUID(), aksi: "sahkan", semula: "menunggu" })).kode, 404);
});
