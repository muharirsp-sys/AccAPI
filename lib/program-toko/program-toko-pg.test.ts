/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) kewajiban program per toko. SKEMA SEKALI-PAKAI (LIKE public.* + 0072; DROP di akhir), route ASLI, sesi Better Auth dipalsukan.
 * Yang dijaga: satu isian = satu program, toko dikunci ke principalnya, Sales hanya mengirim bukti toko rutenya sesudah check-in, satu bukti berjalan per masa, pengirim tidak memeriksa buktinya sendiri,
 * realisasi hanya dari faktur principal itu selama programnya, dan divisi lain tidak melihat program maupun fotonya. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import sharp from "sharp";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_program_${randomUUID().slice(0, 8)}`, FOTO: string[] = [];
const TABEL = ["user", "user_group", "group_permission", "branch", "customer", "item", "accurate_employee", "sales_profile", "jks_master", "sales_return", "ao_control_daily", "kunjungan_luar_rute", "pengganti_kunjungan", "toko_grup", "kalender_kerja", "omzet_barang_hari", "omzet_hari_status", "promo_rule", "promo_outlet"];
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/program-toko/route.ts"), foto: typeof import("../../app/api/program-toko/foto/route.ts"), pt: typeof import("./db.ts"), DIR = "";
let sesi: { id: string; name: string; role: string } | null = null;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const hari = (n: number) => { const d = new Date(`${HARI}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
        for (const { k } of (await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t])).rows) await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema},public`);
    pool = new Pool({ connectionString: u.toString(), max: 3 });
    const ddl = await readFile(new URL("../../db/migrations/0072_program_toko.sql", import.meta.url), "utf8");
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "program_toko")!;
    await pool.query(ddl); await pool.query(ddl); // idempoten
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1);
    const rapi = (s: string) => s.slice(s.indexOf("SET lock_timeout")).replace(/\s+/g, " ").trim();
    assert.equal(rapi(m.sql), rapi(ddl), "entri migrate-pg sama dengan berkas 0072");
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'DIVISI A', false, false), (2, 'DIVISI B', false, false)`);
    await q(`INSERT INTO customer (id, "customerNo", name, branch_id, branch_name, category_name) VALUES (1, 'C-1-A', 'TOKO SATU', 1, 'DIVISI A', 'GT'), (2, 'C-1-B', 'TOKO SATU', 2, 'DIVISI B', 'GT'), (3, 'C-2-A', 'TOKO DUA', 1, 'DIVISI A', 'GT'), (4, 'C-3-B', 'TOKO TIGA', 2, 'DIVISI B', 'GT'), (5, 'C-4-A', 'TOKO TUTUP', 1, 'DIVISI A', 'GT')`);
    await q(`UPDATE customer SET suspended = true WHERE id = 5`);
    await q(`INSERT INTO item (id, no, name, unit1_name, unit2_name, ratio2) VALUES (1, 'B1', 'BARANG SATU', 'PCS', 'KRT', 12), (2, 'B2', 'BARANG DUA', 'PCS', NULL, NULL), (3, 'B3', 'BARANG TIGA', 'PCS', 'KRT', 6)`);
    await q(`INSERT INTO accurate_employee (id, number, name, salesman, suspended, branch_id) VALUES (1, 'S-A', 'SALES A', true, false, 1), (2, 'S-B', 'SALES B', true, false, 2), (3, 'S-A2', 'SALES A2', true, false, 1)`);
    await q(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, accurate_linked) VALUES ('p1', 'sa', 'S-A', 'SALES A', true), ('p2', 'sb', 'S-B', 'SALES B', true), ('p3', 'sa2', 'S-A2', 'SALES A2', true)`);
    for (const [id, ...izin] of [["sa", "form_kontrol.view", "form_kontrol.submit"], ["sa2", "form_kontrol.view", "form_kontrol.submit", "program_toko.lihat"], ["sb", "form_kontrol.view", "form_kontrol.submit", "program_toko.lihat"], ["ap", "program_toko.kelola", "program_toko.periksa"], ["cek", "program_toko.periksa"], ["kosong", "summary.view"]]) {
        await q(`INSERT INTO "user" (id, name, email, role) VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff')`, [id]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [id]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [id, k]);
    }
    const f = (cabang: string, no: string, item: string, t: string, dpp: number, qty: number, faktur: string) => q(`INSERT INTO omzet_barang_hari (cabang, customer_no, item_no, tanggal, dpp, qty, faktur, salesman_id, bruto) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $5)`, [cabang, no, item, t, dpp, qty, faktur]);
    await f("DIVISI A", "C-1-A", "B1", hari(-3), 100_000, 24, 1); await f("DIVISI A", "C-1-A", "B2", hari(-2), 50_000, 5, 2); await f("DIVISI B", "C-1-B", "B1", hari(-3), 900_000, 120, 3);
    await f("DIVISI A", "C-1-A", "B1", hari(-40), 700_000, 240, 4); await f("DIVISI A", "C-2-A", "B3", hari(-1), 60_000, 6, 5); await f("DIVISI A", "C-2-A", "B1", hari(-1), 0, 0, 5);
    const w = new URL(PG_URL); w.searchParams.set("options", `-c search_path=${skema}`);
    Object.assign(process.env, { DATABASE_URL: w.toString(), NODE_ENV: "development" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    rute = await import("../../app/api/program-toko/route.ts"); foto = await import("../../app/api/program-toko/foto/route.ts"); pt = await import("./db.ts"); DIR = (await import("../form-kontrol/uploads.ts")).UPLOAD_DIR;
    await mkdir(DIR, { recursive: true });
});
after(async () => { if (!PG_URL) return; for (const n of FOTO) await rm(path.join(DIR, n), { force: true }); await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });
beforeEach(async () => {
    if (!PG_URL) return;
    await pool.query(`BEGIN; SET LOCAL session_replication_role = replica; TRUNCATE program_toko, program_toko_peserta, program_toko_bukti, program_toko_event, ao_control_daily RESTART IDENTITY; COMMIT`);
    await q(`INSERT INTO ao_control_daily (id, sales_code, cust_code, principle, date, status, checkin_at) VALUES ('ao1', 'S-A', 'C-1-A', 'DIVISI A', $1, 'not_visited', now()), ('ao2', 'S-A', 'C-2-A', 'DIVISI A', $1, 'not_visited', NULL)`, [HARI]);
});

type J = Record<string, unknown> & { kode: number };
const sebagai = (id: string | null) => { sesi = id ? { id, name: id.toUpperCase(), role: "staff" } : null; };
const get = async (id: string | null, kueri = ""): Promise<J> => { sebagai(id); const r = await rute.GET(new Request(`http://app.test/api/program-toko${kueri}`)); return { ...await r.json(), kode: r.status }; };
const post = async (id: string | null, b: object): Promise<J> => { sebagai(id); const r = await rute.POST(new Request("http://app.test/api/program-toko", { method: "POST", body: JSON.stringify(b) })); return { ...await r.json(), kode: r.status }; };
const KUNJUNGAN = { salesCode: "S-A", custCode: "C-1-A", principle: "DIVISI A", date: HARI };
const isi = (x: object = {}) => ({ id: randomUUID(), jenis: "display", principal: "DIVISI A", surat: "SP-1", nama: "Display rak depan", kewajiban: "Pasang dua baris di rak depan", dari: hari(-10), sampai: hari(10), toko: ["C-1-A", "C-2"], ...x });
const buat = async (x: object = {}) => { const b = isi(x), h = await post("ap", { baru: b }); assert.equal(h.kode, 200, JSON.stringify(h)); return b.id; };
/** Foto uji: bergaris menurut `pola`, supaya sidiknya berbeda. */
const gambar = async (pola: number) => {
    const w = 90, h = 80, raw = Buffer.alloc(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.fill(((Math.floor(x / 10) * 37 + Math.floor(y / 10) * 91) * pola) % 256, (y * w + x) * 3, (y * w + x) * 3 + 3);
    const n = `uji-${randomUUID()}.jpg`; FOTO.push(n); await writeFile(path.join(DIR, n), await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 90 }).toBuffer()); return `/api/uploads/form-kontrol/${n}`;
};
const bukti = async (programId: string, pola = 1, x: object = {}) => ({ id: randomUUID(), programId, fotoUrl: await gambar(pola), keterangan: "", ...x });
type T = { kode: string; status: string; bukti: { id: string; mirip: string; alasan: string } | null; realisasi: number; barangDibeli: number; tanpaIsi: number; retur: number; returBelum: number; bisaPeriksa: boolean; bisaKirim: boolean };
const toko = async (id: string, siapa = "ap", kueri = "") => Object.fromEntries(((await get(siapa, `?id=${id}${kueri}`)).toko as T[]).map((t) => [t.kode, t]));
const diKunjungan = async () => (await get("sa", `?${new URLSearchParams(KUNJUNGAN)}`));

test("PG program: dibuat sekali, tokonya dikunci ke principalnya, dan hanya pengelola yang boleh", { skip }, async () => {
    const b = isi(), [h1, h2] = await Promise.all([post("ap", { baru: b }), post("ap", { baru: b })]);
    assert.deepEqual([h1.kode, h2.kode, h1.nomor, h2.nomor], [200, 200, `PRG-${HARI.slice(0, 4)}-00001`, `PRG-${HARI.slice(0, 4)}-00001`]);
    assert.deepEqual((await q("SELECT kode_toko, nama FROM program_toko_peserta ORDER BY 1")), [{ kode_toko: "C-1", nama: "TOKO SATU" }, { kode_toko: "C-2", nama: "TOKO DUA" }]);
    assert.equal((await post("ap", { baru: { ...b, nama: "Nama lain sekali" } })).kode, 409, "id sama, isi lain");
    for (const x of [{ kewajiban: "Pasang tiga baris di rak depan" }, { sampai: hari(9) }, { toko: ["C-1-A"] }]) assert.match(String((await post("ap", { baru: { ...b, ...x } })).error), /sudah tersimpan sebagai PRG-/, "isian yang diubah tidak dikira tersimpan");
    assert.equal((await post("ap", { baru: isi({ dari: hari(-60), sampai: hari(-31) }) })).kode, 400, "sudah lama berakhir");
    for (const [x, pola] of [[{ toko: ["C-3"] }, /C-3/], [{ toko: ["C-1-A", "C-1-B"] }, /C-1-B|^$/], [{ toko: ["C-4-A"] }, /C-4-A/], [{ jenis: "listing", barang: ["B1", "B9"] }, /B9/], [{ principal: "DIVISI X" }, /Principal/]] as const) {
        const h = await post("ap", { baru: isi(x) }); if (h.kode !== 200) assert.match(String(h.error), pola); else assert.deepEqual(x, { toko: ["C-1-A", "C-1-B"] }, "hanya kode dengan dasar yang sama yang disatukan");
    }
    for (const siapa of ["cek", "sb", "kosong", "sa"]) assert.equal((await post(siapa, { baru: isi() })).kode, 403, siapa);
    assert.deepEqual([(await get("kosong")).kode, (await get(null)).kode, (await get("cek", "?pilihan=1")).kode], [403, 401, 403]);
    assert.deepEqual((await get("ap", "?pilihan=1")).principal, ["DIVISI A", "DIVISI B"]);
});

test("PG program: Sales mengirim bukti toko rutenya sesudah check-in; satu bukti berjalan; foto lama tidak bisa dipakai lagi", { skip }, async () => {
    const id = await buat(), b = await bukti(id), kirim = (x: object = b, k: object = KUNJUNGAN, siapa = "sa") => post(siapa, { bukti: x, kunjungan: k });
    const lihat = await diKunjungan(); assert.deepEqual([lihat.kode, (lihat.rows as { toko: { status: string } }[]).map((r) => r.toko.status)], [200, ["belum"]]);
    assert.equal((await kirim(b, KUNJUNGAN, "sa2")).kode, 403, "rute Sales lain");
    assert.equal((await kirim(b, { ...KUNJUNGAN, custCode: "C-3-B" })).kode, 409, "toko di luar rute");
    assert.match(String((await kirim(b, { ...KUNJUNGAN, custCode: "C-2-A" })).error), /Check-in dulu/);
    assert.equal((await kirim({ ...b, fotoUrl: "/api/uploads/form-kontrol/tidak-ada.jpg" })).kode, 400); assert.equal((await kirim({ ...b, fotoUrl: "/etc/passwd" })).kode, 400);
    const [h1, h2] = await Promise.all([kirim(), kirim()]); assert.deepEqual([h1.kode, h2.kode], [200, 200]); assert.equal((await q("SELECT count(*)::int n FROM program_toko_bukti"))[0].n, 1);
    assert.equal((await kirim(await bukti(id, 2))).kode, 409, "yang pertama belum diperiksa");
    const t = await toko(id); assert.deepEqual([t["C-1"].status, t["C-1"].bisaPeriksa, t["C-1"].bukti!.mirip, t["C-2"].status], ["menunggu", true, "", "belum"]);
    // Ditolak: Sales melihat alasannya dan mengirim foto baru; foto yang sama persis ditolak, foto yang mirip hanya ditandai.
    assert.equal((await post("cek", { putusan: b.id, terima: false })).kode, 400); assert.equal((await post("cek", { putusan: b.id, terima: false, alasan: "Rak depan tidak terlihat" })).kode, 200);
    assert.deepEqual(((await diKunjungan()).rows as { toko: T }[]).map((r) => [r.toko.status, r.toko.bukti!.alasan]), [["ulang", "Rak depan tidak terlihat"]]);
    assert.equal((await kirim({ ...await bukti(id), fotoUrl: b.fotoUrl })).kode, 409, "berkas foto yang sama");
    assert.equal((await kirim(await bukti(id, 1))).mirip, "", "Sales tidak diberi tahu bukti toko lain"); assert.equal(((await diKunjungan()).rows as { toko: T }[])[0].toko.bukti!.mirip, ""); assert.match((await toko(id))["C-1"].bukti!.mirip, /^PRG-.*TOKO SATU/);
    const baru = (await toko(id))["C-1"].bukti!.id; assert.equal((await post("cek", { putusan: baru, terima: true })).kode, 200); assert.equal((await post("cek", { putusan: baru, terima: true })).kode, 409);
    assert.equal((await toko(id))["C-1"].status, "terpenuhi");
    assert.deepEqual((await q("SELECT aksi FROM program_toko_event ORDER BY id")).map((x) => x.aksi), ["dibuat", "bukti", "ditolak", "bukti", "diterima"]);
    await assert.rejects(q("UPDATE program_toko_event SET isi = 'x'"), /append|hanya|tidak/i); await assert.rejects(q("UPDATE program_toko_bukti SET diperiksa_id = dikirim_id WHERE status = 'diterima'"), /program_toko_bukti_periksa/);
});

test("PG program: pengirim tidak memeriksa sendiri; kantor menyusulkan bulan lalu; yang sudah diterima masih bisa dibatalkan", { skip }, async () => {
    const id = await buat({ tiapBulan: true, dari: hari(-60), sampai: hari(20) }), lalu = new Date(Date.parse(`${HARI.slice(0, 7)}-01`) - 864e5).toISOString().slice(0, 7), b = await bukti(id, 1, { masa: lalu });
    assert.equal((await post("sa", { bukti: b, kunjungan: KUNJUNGAN })).kode, 200, "masa dari ponsel diabaikan, selalu bulan berjalan");
    assert.equal((await q("SELECT masa FROM program_toko_bukti"))[0].masa, HARI.slice(0, 7));
    const s = await bukti(id, 2, { masa: lalu }); assert.equal((await post("cek", { bukti: s, kode: "C-2" })).kode, 403); assert.equal((await post("ap", { bukti: s, kode: "C-3" })).kode, 409, "bukan peserta"); assert.equal((await post("ap", { bukti: s, kode: "C-2" })).kode, 200);
    assert.equal((await post("ap", { putusan: s.id, terima: true })).kode, 403, "buktinya sendiri"); assert.equal((await post("sa", { putusan: s.id, terima: true })).kode, 403);
    assert.equal((await post("cek", { putusan: s.id, terima: true })).kode, 200);
    const r = await get("ap", `?id=${id}&masa=${lalu}`); assert.equal(r.masa, lalu); assert.deepEqual((r.toko as T[]).map((t) => [t.kode, t.status]).sort(), [["C-1", "lewat"], ["C-2", "terpenuhi"]]);
    assert.equal((await post("cek", { putusan: s.id, terima: false, alasan: "Ternyata toko lain", semula: "menunggu" })).kode, 409, "layar basi"); assert.equal((await post("cek", { putusan: s.id, terima: false, alasan: "Ternyata toko lain", semula: "diterima" })).kode, 200); assert.equal((await toko(id, "ap", `&masa=${lalu}`))["C-2"].status, "lewat");
    const [d] = (await get("ap")).rows as { antrean: number; toko: number; jumlah: Record<string, number> }[]; assert.deepEqual([d.antrean, d.toko, d.jumlah], [1, 2, { menunggu: 1, belum: 1 }]);
});

test("PG program: target pembelian dan listing dihitung dari faktur principal itu selama programnya", { skip }, async () => {
    const P = { jenis: "pembelian", target: 150_000 }, rp = await toko(await buat({ ...P, satuan: "RP" })), krt = await toko(await buat({ ...P, satuan: "KRT", target: 2 })), pcs = await toko(await buat({ ...P, satuan: "PCS", target: 30, barang: ["B1"] })), listing = await toko(await buat({ jenis: "listing", barang: ["B1", "B3"] }));
    assert.deepEqual([Math.round(rp["C-1"].realisasi), rp["C-1"].status, Math.round(rp["C-2"].realisasi), rp["C-2"].status], [166_500, "terpenuhi", 66_600, "kurang"]);
    assert.deepEqual([krt["C-1"].realisasi, krt["C-1"].tanpaIsi, krt["C-1"].status, krt["C-2"].realisasi], [2, 1, "terpenuhi", 1]);
    assert.deepEqual([pcs["C-1"].realisasi, pcs["C-1"].status, pcs["C-2"].realisasi], [24, "kurang", 0]);
    assert.deepEqual([listing["C-1"].barangDibeli, listing["C-1"].status, listing["C-2"].barangDibeli], [1, "belum", 1], "barang bonus bernilai nol tidak dihitung dibeli");
    const n = await pt.perluProgram(["C-1-A", "C-2-A", "C-3-B"], "DIVISI A", HARI); assert.deepEqual(["C-1-A", "C-2-A", "C-3-B", "C-9"].map(n), [2, 4, 0, 0]);
    const id = (await q("SELECT id FROM program_toko WHERE jenis = 'pembelian' LIMIT 1"))[0].id; assert.equal((await post("sa", { bukti: await bukti(id), kunjungan: KUNJUNGAN })).kode, 409, "tidak perlu bukti");
});

test("PG program: retur dikurangkan menurut barang dan divisinya, faktur sesudah dihentikan tidak ikut, dan angka program panjang tidak menyusut", { skip }, async () => {
    const P = { jenis: "pembelian", satuan: "RP", target: 150_000 }, id = await buat(P), r = (n: number, no: string, nomor: string) => q("INSERT INTO sales_return (id, customer_no, number, trans_date, total_amount) VALUES ($1, $2, $3, $4, 1000)", [n, no, nomor, hari(-1).split("-").reverse().join("/")]);
    const { SERI_DIVISI } = await import("../retur-divisi.ts"); Object.assign(SERI_DIVISI, { UJA: "DIVISI A", UJB: "DIVISI B" });
    // Seri nomor uji: huruf A dan B memilih divisinya, kode tokonya tidak.
    await r(1, "C-1-A", "RJN/2612/UJA00001"); await r(2, "C-1-A", "RJN/2612/UJB00001"); await r(3, "C-1-B", "RJN/2612/UJB00002"); await r(4, "C-1-A", "RSJ/2612/UJA00001");
    const { returBelumTerbaca } = pt, { isiReturToko } = await import("../form-kontrol/omzet-segar.ts"), nilai = async (p: string) => { const t = (await toko(p))["C-1"]; return [Math.round(t.realisasi), Math.round(t.retur), t.returBelum, t.status]; };
    assert.deepEqual([await nilai(id), await returBelumTerbaca(HARI), (await get("ap", `?id=${id}`)).fakturDari], [[166_500, 0, 1, "retur"], [1], null], "barangnya belum terbaca: disebut, belum dikurangkan");
    // Retur nomor 1: 12 pcs B1 (1 karton, 50.000) dan 2 pcs B2 (20.000).
    const simpan = async (n: number) => { await q(`INSERT INTO retur_barang (retur_id, total, barang) VALUES ($1, (SELECT total_amount FROM sales_return WHERE id = $1), '[{"no":"B1","dpp":50000,"qty":12},{"no":"B2","dpp":20000,"qty":2}]') ON CONFLICT (retur_id) DO UPDATE SET total = excluded.total`, [n]); }, diminta: number[] = [];
    assert.deepEqual(await isiReturToko(HARI, async (n) => { diminta.push(n); await simpan(n); }, Date.now(), 0), { kosong: 4, terisi: 4, dihapus: 0, gagal: 0 }); assert.deepEqual([diminta, await returBelumTerbaca(HARI)], [[1, 4, 3, 2], []], "retur program dulu, lalu retur baru toko lain untuk angka principal");
    assert.deepEqual(await nilai(id), [88_800, 77_700, 0, "kurang"], "hanya retur divisinya sendiri; retur bonus dan divisi lain tidak ikut");
    assert.deepEqual(await nilai(await buat({ ...P, satuan: "KRT", target: 2 })), [1, 1, 0, "kurang"]); assert.deepEqual(await nilai(await buat({ ...P, satuan: "PCS", target: 10, barang: ["B1"] })), [12, 12, 0, "terpenuhi"], "hanya barang programnya");
    assert.deepEqual(await nilai(await buat({ ...P, sampai: hari(-2) })), [166_500, 0, 0, "terpenuhi"], "retur sesudah program berakhir tidak ikut");
    await q("UPDATE sales_return SET total_amount = 900 WHERE id = 1"); assert.deepEqual([(await nilai(id))[2], await returBelumTerbaca(HARI)], [1, [1]], "retur yang nilainya diubah dibaca lagi"); await q("DELETE FROM sales_return"); await q("DELETE FROM retur_barang");
    await q("UPDATE program_toko SET dihentikan_pada = now() - interval '3 days', dihentikan_nama = 'AP', dihentikan_sebab = 'Uji coba' WHERE id = $1", [id]); assert.equal(Math.round((await toko(id))["C-1"].realisasi), 111_000, "faktur dua hari lalu tidak ikut");
    const { awalSimpan, buangLama } = await import("../form-kontrol/omzet-barang.ts"), dari = hari(-300), lama = await buat({ ...P, dari, sampai: hari(20), target: 900_000 });
    await q("INSERT INTO omzet_barang_hari (cabang, customer_no, item_no, tanggal, dpp, qty, faktur, salesman_id, bruto) VALUES ('DIVISI A', 'C-1-A', 'B1', $1, 200000, 24, 1, 1, 200000)", [hari(-280)]); await q("INSERT INTO omzet_hari_status (tanggal, faktur, tanpa_rincian, sidik, dihitung_pada) VALUES ($1, 1, 0, 'x', now())", [hari(-280)]);
    for (const [n, h] of [[5, -290], [6, -310]] as const) { await q("INSERT INTO sales_return (id, customer_no, number, trans_date, total_amount) VALUES ($1, 'C-1-A', 'RJN/2612/UJA00009', $2, 0)", [n, hari(h).split("-").reverse().join("/")]); await q("INSERT INTO retur_barang (retur_id, total, barang) VALUES ($1, 0, '[]')", [n]); } await q("INSERT INTO retur_barang (retur_id, total, barang) VALUES (99, 0, '[]')");
    const awal = await awalSimpan(hari(-200), HARI); assert.equal(awal, dari); await buangLama(awal); assert.deepEqual((await q("SELECT retur_id::int AS id FROM retur_barang ORDER BY 1")).map((x) => x.id), [5, 6], "barang retur disimpan selama returnya ada: dasar sisa yang boleh diretur"); assert.deepEqual([(await toko(lama))["C-1"].status, (await get("ap", `?id=${lama}`)).fakturDari], ["terpenuhi", hari(-280)]);
    await q("UPDATE program_toko SET dari = $1, sampai = $2 WHERE id = $3", [hari(-700), hari(-401), lama]); assert.equal(await awalSimpan(hari(-200), HARI), hari(-200), "yang sudah lama berakhir tidak menahan data"); await q("DELETE FROM omzet_barang_hari WHERE tanggal = $1", [hari(-280)]);
});

test("PG program: divisi lain tidak melihat program maupun fotonya; toko dikeluarkan dan program dihentikan", { skip }, async () => {
    const id = await buat(), b = await bukti(id); await post("sa", { bukti: b, kunjungan: KUNJUNGAN });
    const lihat = async (siapa: string) => { sebagai(siapa); return (await foto.GET(new Request(`http://app.test/api/program-toko/foto?id=${b.id}`))).status; };
    assert.deepEqual([((await get("sa2")).rows as unknown[]).length, ((await get("sb")).rows as unknown[]).length, (await get("sb", `?id=${id}`)).kode, (await get("sa2", `?id=${id}`)).kode], [1, 0, 404, 200]);
    assert.deepEqual([await lihat("sa"), await lihat("sa2"), await lihat("sb"), await lihat("kosong"), await lihat("cek")], [200, 200, 404, 404, 200]);
    assert.ok((await pt.fotoDisimpan()).includes(b.fotoUrl)); assert.equal((await pt.fotoDisimpan(hari(500))).length, 0);
    assert.equal((await post("ap", { id, aksi: "peserta", keluar: ["C-1"] })).kode, 200); assert.equal(((await diKunjungan()).rows as unknown[]).length, 0); assert.deepEqual(Object.keys(await toko(id)), ["C-2"]);
    assert.equal((await post("ap", { id, aksi: "peserta", tambah: ["C-3"] })).kode, 400); assert.equal((await post("ap", { id, aksi: "peserta", tambah: "C-1-A" })).kode, 200); assert.equal((await toko(id))["C-1"].status, "menunggu", "buktinya kembali bersama tokonya");
    assert.equal((await post("cek", { id, aksi: "hentikan", alasan: "Dibatalkan principal" })).kode, 403); assert.equal((await post("ap", { id, aksi: "hentikan", alasan: "x" })).kode, 400); assert.equal((await post("ap", { id, aksi: "hentikan", alasan: "Dibatalkan principal" })).kode, 200);
    assert.equal(((await diKunjungan()).rows as unknown[]).length, 0); assert.deepEqual([((await get("ap")).rows as unknown[]).length, ((await get("ap", "?lama=1")).rows as unknown[]).length], [0, 1]);
    assert.equal((await post("ap", { id, aksi: "peserta", tambah: ["C-1"] })).kode, 409);
});

test("PG program: promo dari surat tampil di toko pesertanya dan bisa menjadi isian awal", { skip }, async () => {
    const r = (surat: string, x: object = {}) => { const k = { surat_program: surat, principal: "Divisi A", promo_label: `Promo ${surat}`, item_code: "B1", customer_code: "", period_start: hari(-5), period_end: hari(5), trigger_qty: 1_000_000, trigger_unit: "RP", benefit_type: "DISC_PCT", benefit_value: "5", benefit_unit: "", channel: "", outlet_list: "", outlet_list_mode: "", first_po: false, active: true, ...x }; return q(`INSERT INTO promo_rule (${Object.keys(k).join(", ")}) VALUES (${Object.keys(k).map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(k)); };
    await r("S-UMUM"); await r("S-LOYAL", { outlet_list: "LOYAL", outlet_list_mode: "INCLUDE", first_po: true }); await r("S-KECUALI", { outlet_list: "LOYAL", outlet_list_mode: "EXCLUDE" }); await r("S-B", { principal: "DIVISI B" }); await r("S-HABIS", { period_end: hari(-1) });
    await q(`INSERT INTO promo_outlet (list_name, customer_code, period_start, period_end, active) VALUES ('LOYAL', 'C-1', $1, $2, true)`, [hari(-5), hari(5)]);
    assert.deepEqual(((await diKunjungan()).promo as { surat: string }[]).map((x) => x.surat).sort(), ["S-LOYAL", "S-UMUM"]);
    const s = await get("ap", "?surat=S-LOYAL&principal=DIVISI A"); assert.deepEqual([s.toko, s.barang, s.poPertama, s.sampai], [["C-1"], ["B1"], true, hari(5)]);
    assert.deepEqual([(await get("ap", "?surat=S-HABIS&principal=DIVISI A")).kode, (await get("cek", "?surat=S-LOYAL&principal=DIVISI A")).kode], [404, 403]);
});
