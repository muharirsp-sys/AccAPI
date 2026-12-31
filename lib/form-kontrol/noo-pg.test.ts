/* NOO (toko baru dari kunjungan salesman, owner 13 Okt 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): route ASLI pada SKEMA
 * SEKALI-PAKAI (tabel disalin `LIKE public.*` + db/migrations/0033 + 0034 + 0035, search_path hanya skema itu, DROP di akhir). Sesi Better Auth
 * dipalsukan; izin dari tabel grup nyata; route memakai `headers()` -> lingkup permintaan Next tiruan (pola fk-msm2-pg.test.ts).
 * Dibuktikan: pengajuan multipart + kunjungan hari ini; cakupan per peran (salesman/SPV tim/SPV lain/SM/Admin/Admin Sales/Manager preset
 * produksi/Viewer); PRIVASI KTP (NIK tak pernah di respons daftar/rincian/galat/audit; lihat KTP dicatat; tanpa hak 403/404; SM pengganti
 * boleh); pembanding duplikat lintas tim tersamar (peninjau A R3); duplikat + konfirmasi wajib; transisi + serentak dengan KUNCI BARIS
 * DIPEGANG (peninjau A S1); HANYA grup Admin menautkan; antrean aktif tak terpotong (> 300 selesai, peninjau A T1); foto kedua gagal tulis ->
 * foto pertama dibuang (R2); body > 10,5 MB 413 + > 40 MP ditolak (R4); id sama isian beda 409; ORDER NOO ditolak; kunjungan ulang;
 * DDL_NOO 2× idempoten + VERIFIKASI (+ sabotase), migrate-pg OK->SKIP, = 0035 = Drizzle; RBAC_PRESET_NOO idempoten; R4 status pengajuan NOO di baris rute (nooStatus/alasan tolak, satu query, tanpa data pribadi). Berkas foto uji ditulis ke data/private/noo
 * worktree dan dihapus di akhir. Data contoh generik. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import sharp from "sharp";
import { getTableConfig } from "drizzle-orm/pg-core";
import { nooToko } from "../../db/schema.ts";
import { NOO_DIR } from "./uploads.ts";
import { pasangKunjungan } from "./uji-skema.ts";
import { pasangAccurate } from "../toko-baru/uji-accurate.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";

const TABEL = ["user", "access_group", "user_group", "group_permission", "permission_audit_log", "sales_profile", "jks_master", "ao_control_daily",
    "salesman_daily_report", "merchandising_check", "kontrol_audit_log", "customer", "branch", "accurate_employee", "item", "no_order_reason",
    "accurate_oauth_session", "accurate_write_attempt", "accurate_write_attempt_reopen", "toko_koordinat", "toko_telepon", "riwayat_lama"];
const skema = `uji_noo_${randomUUID().slice(0, 8)}`;
const skemaLain: string[] = [];
let admin: Pool;
let pool: Pool;
const urlSkema = (s = skema) => { const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${s}`); return u.toString(); };
const berkas = (rel: string) => readFile(new URL(rel, import.meta.url), "utf8");
const HARI_INI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const NIK_A = "7371010101010012", NIK_B = "7371020202020034", NIK_C = "7371030303030056";

type Route = (req: Request, ctx?: unknown) => Promise<Response>;
async function muat() {
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const r = (p: string) => import(p) as Promise<Record<string, Route>>;
    return {
        ...await import("next/dist/server/app-render/work-async-storage.external.js"),
        ...await import("next/dist/server/app-render/work-unit-async-storage.external.js"),
        auth: (await import("../auth.ts")).auth,
        dbMod: await import("../db.ts"),
        noo: await r("../../app/api/form-kontrol/noo/route.ts"),
        satu: await r("../../app/api/form-kontrol/noo/[id]/route.ts"),
        lib: await import("./noo.ts"),
        aturan: await import("./noo-aturan.ts"),
        ktp: await r("../../app/api/form-kontrol/noo/[id]/ktp/route.ts"),
        foto: await r("../../app/api/form-kontrol/noo/[id]/foto-toko/route.ts"),
        ao: await r("../../app/api/form-kontrol/ao-control/route.ts"),
        luar: await r("../../app/api/form-kontrol/luar-rute/route.ts"),
        periksa: await r("../../app/api/form-kontrol/noo/periksa/route.ts"),
        toko: await r("../../app/api/form-kontrol/luar-rute/toko/route.ts"),
        daftarkan: await r("../../app/api/form-kontrol/luar-rute/daftar/route.ts"),
        konf: await r("../../app/api/form-kontrol/luar-rute/konfirmasi/route.ts"),
        batal: await r("../../app/api/form-kontrol/luar-rute/batal/route.ts"),
        visit: await r("../../app/api/form-kontrol/visit/route.ts"),
        checkin: await r("../../app/api/form-kontrol/checkin/route.ts"),
        spv: await r("../../app/api/form-kontrol/spv-dashboard/route.ts"),
    };
}
let m: Awaited<ReturnType<typeof muat>>;
let acc: Awaited<ReturnType<typeof pasangAccurate>>;

// Sesi per permintaan di AsyncLocalStorage (bukan variabel global): dua permintaan SERENTAK dari akun berbeda tidak saling menimpa sesi.
type Sesi = { id: string; name: string; role: string };
const sesiAls = new AsyncLocalStorage<Sesi | null>();
async function sebagai<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    const sesi: Sesi | null = (await pool.query(`SELECT id, name, role FROM "user" WHERE id = $1`, [userId])).rows[0] ?? null;
    const store = { route: "/uji", forceStatic: false, dynamicShouldError: false };
    const unit = { type: "private-cache", phase: "render", headers: new Headers({ host: "app.test" }) };
    return sesiAls.run(sesi, () => m.workAsyncStorage.run(store as never, () => m.workUnitAsyncStorage.run(unit as never, fn)));
}
const req = (url: string, method = "GET", body?: unknown) => new Request(`http://app.test${url}`, {
    method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
});
type J = { status: number; body: Record<string, unknown>; teks: string; header: Headers };
async function jawab(res: Response): Promise<J> {
    const teks = await res.text();
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(teks) as Record<string, unknown>; } catch { /* bukan JSON (gambar) */ }
    return { status: res.status, body, teks, header: res.headers };
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

let JPEG: Buffer;
const ISIAN = { namaToko: "TOKO BARU A", namaPemilik: "PEMILIK A", alamat: "JL. CONTOH 1 CABANG A", noHp: "0812-3456-7890", nik: NIK_A,
    namaKtp: "PEMILIK A", alamatKtp: "JL. KTP 1", kota: "MAKASSAR", lng: "119.432700", akurasi: "15" };
/** Tiap pengajuan berjarak 1,1 km dari yang lain, supaya kemiripan toko hanya terjadi bila uji memang memintanya. */
let urutan = 0;
function formNoo(o: Record<string, string | null> = {}, foto: { toko?: Buffer | null; ktp?: Buffer | null; tipe?: string } = {}) {
    const f = new FormData();
    const isi: Record<string, string | null> = { id: randomUUID(), salesCode: "M-SLA", principle: "PRINCIPLE A", ...ISIAN, ...(urutan ? { alamat: `JL. J${urutan}` } : {}), lat: String(-5.1477 + 0.01 * urutan++), ...o };
    for (const [k, v] of Object.entries(isi)) if (v !== null) f.set(k, v);
    const tipe = foto.tipe ?? "image/jpeg";
    if (foto.toko !== null) f.set("fotoToko", new File([new Uint8Array(foto.toko ?? JPEG)], "toko.jpg", { type: tipe }));
    if (foto.ktp !== null) f.set("fotoKtp", new File([new Uint8Array(foto.ktp ?? JPEG)], "ktp.jpg", { type: tipe }));
    return { f, id: isi.id as string };
}
/** Seperti peramban: multipart diserialisasi lebih dulu sehingga Content-Length terpasang (route menolak kiriman tanpa ukuran, 411). */
const ajukan = async (u: string, f: FormData, headers?: Record<string, string>) => {
    const r0 = new Request("http://app.test/api/form-kontrol/noo", { method: "POST", body: f });
    const isi = new Uint8Array(await r0.arrayBuffer());
    const h = { "content-type": r0.headers.get("content-type")!, "content-length": String(isi.byteLength), ...headers };
    return jawab(await sebagai(u, () => m.noo.POST(new Request("http://app.test/api/form-kontrol/noo", { method: "POST", body: isi, headers: h }))));
};
const daftar = async (u: string, q = "") => jawab(await sebagai(u, () => m.noo.GET(req(`/api/form-kontrol/noo${q}`))));
const rinci = async (u: string, id: string, q = "") => jawab(await sebagai(u, () => m.satu.GET(req(`/api/form-kontrol/noo/${id}${q}`), ctx(id))));
const aksi = async (u: string, id: string, isi: Record<string, unknown>) =>
    jawab(await sebagai(u, () => m.satu.POST(req(`/api/form-kontrol/noo/${id}`, "POST", isi), ctx(id))));
const lihatKtp = async (u: string, id: string) => jawab(await sebagai(u, () => m.ktp.POST(req(`/api/form-kontrol/noo/${id}/ktp`, "POST"), ctx(id))));
const fotoToko = async (u: string, id: string) => jawab(await sebagai(u, () => m.foto.GET(req(`/api/form-kontrol/noo/${id}/foto-toko`), ctx(id))));
const BUTIR_SPV = ["lokasi", "pemilik", "baru"], BUTIR_TAX = ["cocok", "jelas"];
const setujuiSaja = (u: string, id: string, isi: Record<string, unknown> = {}) => aksi(u, id, { aksi: "setujui", butir: BUTIR_SPV, ...isi });
/** SPV membuka KTP-nya dulu, lalu menyetujui. */
const setujui = async (u: string, id: string, isi: Record<string, unknown> = {}) => { await lihatKtp(u, id); return setujuiSaja(u, id, isi); };
const setujuiTax = async (id: string, isi: Record<string, unknown> = {}) => {
    const k = await lihatKtp("u-tax", id);
    return aksi("u-tax", id, { aksi: "setujui_tax", butir: BUTIR_TAX, nik: k.body.nik, namaKtp: k.body.namaKtp, alamatKtp: k.body.alamatKtp, ...isi });
};
const tolakHalus = (j: J) => [j.status, j.body.kode ?? j.body.error];
const nAudit = async (action: string, id?: string) => (await pool.query(`SELECT count(*)::int n FROM kontrol_audit_log WHERE entity = 'noo' AND action = $1
    AND ($2::text IS NULL OR entity_id = $2)`, [action, id ?? null])).rows[0].n as number;
/**
 * Pegang kunci baris noo_toko `id` di koneksi lain, jalankan aksi serentak, TUNGGU sampai dua backend terbukti terhalang kunci itu
 * (langsung atau di belakang penunggu lain), lalu lepas. Tanpa ini "serentak" praktis berurutan dan uji tidak bisa merah (peninjau A S1).
 */
async function denganKunciBaris(id: string, jalan: () => Promise<J>[]): Promise<J[]> {
    const k = await pool.connect();
    let janji: Promise<J>[] = [];
    try {
        await k.query("BEGIN");
        await k.query(`SELECT 1 FROM noo_toko WHERE id = $1 FOR UPDATE`, [id]);
        const pid = (await k.query(`SELECT pg_backend_pid() p`)).rows[0].p as number;
        janji = jalan();
        for (let i = 0; ; i++) {
            const n = (await admin.query(`WITH RECURSIVE t(p) AS (SELECT $1::int UNION SELECT a.pid FROM pg_stat_activity a JOIN t ON t.p = ANY(pg_blocking_pids(a.pid)))
                SELECT count(*)::int - 1 n FROM t`, [pid])).rows[0].n as number;
            if (n >= 2) break;
            assert.ok(i < 200, `dua aksi tidak pernah menunggu kunci baris (terhalang: ${n})`);
            await new Promise((r) => setTimeout(r, 50));
        }
    } finally {
        await k.query("COMMIT");
        k.release();
    }
    return Promise.all(janji);
}
const tanpaNik = (teks: string, ...nik: string[]) => { for (const n of nik) assert.ok(!teks.includes(n), "NIK lengkap bocor di respons"); };

before(async () => {
    if (!PG_URL) return;
    JPEG = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#88aa44" } }).jpeg().toBuffer();
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    pool = new Pool({ connectionString: urlSkema(), max: 3 });
    await pool.query(await berkas("../../db/migrations/0033_order_cabang.sql"));
    await pool.query(await berkas("../../db/migrations/0034_kunjungan_luar_rute.sql"));
    await pool.query(await berkas("../../db/migrations/0049_luar_rute_alasan.sql"));
    await pool.query(await berkas("../../db/migrations/0035_noo_toko.sql"));
    await pool.query(await berkas("../../db/migrations/0098_alur_noo.sql"));
    // Supervisor Review (SR-1): sales_profile.no_hp — Drizzle memilih semua kolom sales_profile.
    await pool.query(await berkas("../../db/migrations/0036_supervisor_review.sql"));
    // JKS Web-LL + Item Super (owner 13 Nov 2026): kolom baru jks_master/sales_profile + tabel item super — Drizzle memilih semua kolom.
    await pool.query(await berkas("../../db/migrations/0041_jks_item_super.sql"));
    await pool.query(await berkas("../../db/migrations/0042_gps_kunjungan.sql"));
    await pasangKunjungan(pool);
    const p = pool;
    await p.query(`INSERT INTO "user" (id, name, email, "emailVerified", role, "createdAt", "updatedAt") VALUES
        ('u-sla', 'Sales A', 'sla@uji.test', true, 'staff', now(), now()),
        ('u-slb', 'Sales B', 'slb@uji.test', true, 'staff', now(), now()),
        ('u-slc', 'Sales C', 'slc@uji.test', true, 'staff', now(), now()),
        ('u-spva', 'SPV A (SPV)', 'spva@uji.test', true, 'spv', now(), now()),
        ('u-spvb', 'SPV B (SPV)', 'spvb@uji.test', true, 'spv', now(), now()),
        ('u-sma', 'SM A (SM)', 'sma@uji.test', true, 'sm', now(), now()),
        ('u-admin', 'Admin A', 'admin@uji.test', true, 'admin', now(), now()),
        ('u-adms', 'Admin Sales A', 'adms@uji.test', true, 'admin_sales', now(), now()),
        ('u-mgr', 'Manager A', 'mgr@uji.test', true, 'manager', now(), now()),
        ('u-tax', 'Tax A', 'tax@uji.test', true, 'manager', now(), now()),
        ('u-vw', 'Viewer A', 'vw@uji.test', true, 'manager', now(), now())`);
    await p.query(`INSERT INTO access_group (id, name, created_at, updated_at) VALUES ('g-sales', 'Salesman', now(), now()), ('g-spv', 'SPV', now(), now()),
        ('g-sm', 'SM', now(), now()), ('g-admin', 'Admin', now(), now()), ('g-adms', 'Admin Sales', now(), now()), ('g-mgr', 'Manager', now(), now()),
        ('g-tax', 'Tax', now(), now()), ('g-vw', 'Viewer', now(), now())`);
    const izin = async (g: string, k: string[]) => p.query(`INSERT INTO group_permission (group_id, permission_key) SELECT $1, k FROM unnest($2::text[]) k`, [g, k]);
    await izin("g-sales", ["form_kontrol.view", "form_kontrol.submit", "websales.view", "websales.create"]);
    await izin("g-spv", ["form_kontrol.view", "form_kontrol.submit", "form_kontrol.noo_setujui"]);
    await izin("g-sm", ["form_kontrol.view", "form_kontrol.submit", "form_kontrol.noo_setujui"]);
    await izin("g-admin", ["form_kontrol.view", "form_kontrol.submit", "form_kontrol.manage", "form_kontrol.noo_setujui", "form_kontrol.noo_ktp",
        "form_kontrol.noo_tautkan", "order.view", "order.create", "websales.create"]);
    await izin("g-adms", ["form_kontrol.view", "form_kontrol.submit", "form_kontrol.manage"]);
    // Manager = preset produksi (scripts/seed-rbac-presets.ts: form_kontrol view/submit/manage); Viewer = form_kontrol.view saja.
    await izin("g-mgr", ["form_kontrol.view", "form_kontrol.submit", "form_kontrol.manage"]);
    await izin("g-vw", ["form_kontrol.view"]);
    await izin("g-tax", ["form_kontrol.view", "form_kontrol.noo_pajak"]);
    await p.query(`INSERT INTO user_group (user_id, group_id, assigned_at) SELECT u, g, now() FROM (VALUES ('u-sla', 'g-sales'), ('u-slb', 'g-sales'),
        ('u-slc', 'g-sales'), ('u-spva', 'g-spv'), ('u-spvb', 'g-spv'), ('u-sma', 'g-sm'), ('u-admin', 'g-admin'), ('u-adms', 'g-adms'), ('u-mgr', 'g-mgr'),
        ('u-tax', 'g-tax'), ('u-vw', 'g-vw')) v(u, g)`);
    // Tim A (SPV A, SM A): M-SLA + M-SLC. Tim B (SPV B, SM B): M-SLB. Semua cabang A, principal JKS "PRINCIPLE A" (M-SLA, M-SLB); M-SLC tanpa JKS.
    await p.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, principle, branch, channel, spv_name, sm_name, accurate_linked, created_at, updated_at) VALUES
        ('sp-a', 'u-sla', 'M-SLA', 'SALES A', 'PRINCIPLE A', 'CABANG A', 'TT', 'SPV A', 'SM A', true, now(), now()),
        ('sp-c', 'u-slc', 'M-SLC', 'SALES C', 'CABANG A', 'CABANG A', 'TT', 'SPV A', 'SM A', true, now(), now()),
        ('sp-b', 'u-slb', 'M-SLB', 'SALES B', 'PRINCIPLE A', 'CABANG A', 'TT', 'SPV B', 'SM B', true, now(), now())`);
    await p.query(`INSERT INTO branch (id, name) VALUES (201, 'CABANG A'), (202, 'CABANG B')`);
    await p.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended) VALUES
        (1, 'M-SLA', 'SALES A', 201, true, false), (2, 'M-SLB', 'SALES B', 201, true, false), (3, 'M-SLC', 'SALES C', 201, true, false)`);
    await p.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, channel,
            visit_frequency, is_active, created_at, updated_at) VALUES
        ('j1', 'M-SLA', 'SALES A', 'C-100001', 'PELANGGAN A', 'SENIN', 'all', 'PRINCIPLE A', 'TT', 4, true, now(), now()),
        ('j2', 'M-SLB', 'SALES B', 'C-100002', 'PELANGGAN B', 'SENIN', 'all', 'PRINCIPLE A', 'TT', 4, true, now(), now())`);
    // Enam pelanggan biasa di CABANG A: cukup untuk membaca akhiran kode (CBA) dan batas piutang yang lazim di divisi itu.
    await p.query(`INSERT INTO customer (id, "customerNo", name, alamat, branch_id, branch_name, category_name, suspended, credit_limit_enabled, credit_limit_amount, credit_age_limit_enabled, credit_age_limit_days)
        SELECT i, 'C-10000' || i || '-CBA', 'PELANGGAN ' || chr(64 + i), 'JL. LAMA ' || i, 201, 'CABANG A', 'TT', false, true, 300000, true, 21 FROM generate_series(1, 6) i`);

    process.env.DATABASE_URL = urlSkema();
    delete process.env.LOCAL_AUTH_BYPASS;
    m = await muat();
    Object.defineProperty(m.auth.api, "getSession", { configurable: true,
        value: async () => { const sesi = sesiAls.getStore(); return sesi ? { user: { ...sesi, email: `${sesi.id}@uji.test` }, session: { id: "s" } } : null; } });
    acc = await pasangAccurate(pool, "u-admin", { "CABANG A": 201, "CABANG B": 202 });
});

after(async () => {
    if (!PG_URL) return;
    // Berkas foto uji (nama dari baris skema ini) dihapus dari data/private/noo worktree.
    const nama = (await pool.query(`SELECT foto_toko, foto_ktp FROM noo_toko`)).rows.flatMap((r) => [r.foto_toko, r.foto_ktp]) as string[];
    await Promise.all(nama.map((n) => unlink(path.join(NOO_DIR, n)).catch(() => undefined)));
    acc.lepas();
    await pool?.end();
    await m?.dbMod.pool.end();
    for (const s of [skema, ...skemaLain]) await admin.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`);
    await admin.end();
});

let ID_A = "", KODE_A = "";

test("ajukan: multipart salesman -> 201, kunjungan HARI INI bertanda luar rute (kode NOO), foto di folder privat, audit tanpa NIK/HP; kirim ulang = baris sama", { skip: pgSkip }, async () => {
    const { f, id } = formNoo();
    const a = await ajukan("u-sla", f);
    assert.equal(a.status, 201, a.teks);
    tanpaNik(a.teks, NIK_A);
    const row = a.body.row as Record<string, unknown>;
    assert.match(String(row.kode), /^NOO-[0-9A-Z]{8}$/);
    assert.deepEqual([row.status, row.nikTersamar, row.noHp, row.namaToko, row.branchName, row.tanggal, row.gpsFlag],
        ["menunggu_spv", "7371••••••••0012", "081234567890", "TOKO BARU A", "CABANG A", HARI_INI, null]);
    ID_A = id; KODE_A = String(row.kode);
    const db = (await pool.query(`SELECT nik, no_hp, foto_toko, foto_ktp, branch_id FROM noo_toko WHERE id = $1`, [id])).rows[0];
    assert.deepEqual([db.nik, db.no_hp, Number(db.branch_id)], [NIK_A, "081234567890", 201]);
    for (const n of [db.foto_toko, db.foto_ktp]) {
        assert.match(n, /^[0-9a-f-]{36}\.jpg$/);
        const p = path.join(NOO_DIR, n);
        assert.ok((await stat(p)).size > 0, "berkas tertulis di folder privat");
        assert.ok(!p.includes(`${path.sep}public${path.sep}`) && !p.includes(`${path.sep}uploads${path.sep}`), "bukan public/ atau data/uploads");
    }
    const k = (await pool.query(`SELECT cust_code, cust_name, customer_id, tanggal, konfirmasi FROM kunjungan_luar_rute WHERE cust_code = $1`, [KODE_A])).rows;
    assert.deepEqual(k, [{ cust_code: KODE_A, cust_name: "TOKO BARU A", customer_id: null, tanggal: HARI_INI, konfirmasi: "menunggu" }]);
    const audit = (await pool.query(`SELECT payload FROM kontrol_audit_log WHERE entity = 'noo' AND action = 'buat' AND entity_id = $1`, [id])).rows;
    assert.equal(audit.length, 1);
    const isiAudit = JSON.stringify(audit[0].payload);
    assert.ok(!isiAudit.includes(NIK_A) && !isiAudit.includes("081234567890") && !isiAudit.includes("PEMILIK A"), "audit tanpa NIK/HP/nama pemilik");

    // Rute hari ini + kunjungan: dibuka seperti toko luar rute; check-in tercatat.
    const ruteRes = await jawab(await sebagai("u-sla", () => m.ao.GET(req(`/api/form-kontrol/ao-control?${new URLSearchParams({ salesCode: "M-SLA", principle: "PRINCIPLE A", date: HARI_INI })}`))));
    const kartu = (ruteRes.body.rows as { custCode: string; custName: string; luarRute: boolean }[]).find((r) => r.custCode === KODE_A);
    assert.deepEqual([kartu?.custName, kartu?.luarRute], ["TOKO BARU A", true]);
    const q = new URLSearchParams({ salesCode: "M-SLA", custCode: KODE_A, principle: "PRINCIPLE A", date: HARI_INI });
    assert.equal((await jawab(await sebagai("u-sla", () => m.visit.GET(req(`/api/form-kontrol/visit?${q}`))))).status, 200);
    const ci = await jawab(await sebagai("u-sla", () => m.checkin.POST(req("/api/form-kontrol/checkin", "POST",
        { salesCode: "M-SLA", custCode: KODE_A, principle: "PRINCIPLE A", date: HARI_INI, photoUrl: "/api/uploads/form-kontrol/a.jpg", lat: -5.1477, lng: 119.4327, accuracy: 12 }))));
    assert.equal(ci.status, 200, ci.teks);

    // Kirim ulang id sama (jawaban tak pasti di ponsel) = baris sama, tanpa baris/berkas/audit tambahan.
    const nBerkas = (await pool.query(`SELECT count(*)::int n FROM noo_toko`)).rows[0].n;
    const ulang = await ajukan("u-sla", f);
    assert.equal(ulang.status, 200, ulang.teks);
    assert.equal((ulang.body.row as { kode: string }).kode, KODE_A);
    assert.equal((await pool.query(`SELECT count(*)::int n FROM noo_toko`)).rows[0].n, nBerkas);
    assert.equal(await nAudit("buat", id), 1);
    // Peninjau B R6: id sama dengan isian BERBEDA (salesman mengubah isian sesudah jawaban tak pasti) = 409 ID_BEDA_ISI, bukan 200 baris lama
    // yang diam-diam membuang perubahan.
    const ubah = await ajukan("u-sla", formNoo({ id, namaToko: "TOKO BARU A UBAH" }).f);
    assert.deepEqual([ubah.status, ubah.body.kode, ubah.body.kodeNoo], [409, "ID_BEDA_ISI", KODE_A]);
    assert.ok(String(ubah.body.error).includes(KODE_A), "pesan menyebut pengajuan yang sudah tersimpan");
    tanpaNik(ubah.teks, NIK_A);
    assert.equal((await pool.query(`SELECT nama_toko FROM noo_toko WHERE id = $1`, [id])).rows[0].nama_toko, "TOKO BARU A", "baris lama tidak berubah");
    // id sama dari akun lain = ditolak (bukan baris orang lain).
    const curi = await ajukan("u-slc", formNoo({ id, salesCode: "M-SLC", principle: "CABANG A", nik: NIK_C, noHp: "081299990000" }).f);
    assert.deepEqual([curi.status, curi.body.kode], [409, "ID_TERPAKAI"]);
    tanpaNik(curi.teks, NIK_A);
});

test("ajukan: validasi berkode tanpa nilai pribadi di galat; bukan pemilik / SPV / admin ditolak; principal luar cakupan", { skip: pgSkip }, async () => {
    const kode = (j: J) => [j.status, j.body.kode];
    const nik15 = "737101010101001";
    const g = await ajukan("u-sla", formNoo({ nik: nik15 }).f);
    assert.deepEqual(kode(g), [400, "NIK_TIDAK_SAH"]);
    assert.ok(!g.teks.includes(nik15));
    assert.deepEqual(kode(await ajukan("u-sla", formNoo({ noHp: "0211234567" }).f)), [400, "HP_TIDAK_SAH"]);
    assert.deepEqual(kode(await ajukan("u-sla", formNoo({ lat: null }).f)), [400, "GPS_WAJIB"]);
    assert.deepEqual(kode(await ajukan("u-sla", formNoo({ namaToko: " " }).f)), [400, "ISIAN_WAJIB"]);
    assert.deepEqual(kode(await ajukan("u-sla", formNoo({}, { ktp: null }).f)), [400, "FOTO_WAJIB"]);
    assert.deepEqual(kode(await ajukan("u-sla", formNoo({}, { tipe: "application/pdf" }).f)), [400, "FOTO_TIDAK_SAH"]);
    assert.deepEqual(kode(await ajukan("u-sla", formNoo({ nik: NIK_C, noHp: "081277770000" }, { ktp: Buffer.from("bukan gambar") }).f)), [400, "FOTO_TIDAK_SAH"]);
    assert.deepEqual(kode(await ajukan("u-sla", formNoo({ salesCode: "M-SLB" }).f)), [403, "BUKAN_PEMILIK"]);
    assert.deepEqual(kode(await ajukan("u-spva", formNoo().f)), [403, "BUKAN_PEMILIK"], "SPV tidak mengajukan");
    assert.deepEqual(kode(await ajukan("u-mgr", formNoo().f)), [403, "BUKAN_PEMILIK"], "Manager (punya submit) bukan salesman pemilik");
    assert.equal((await ajukan("u-vw", formNoo().f)).status, 403, "tanpa form_kontrol.submit");
    // Peninjau A R4: body jelas > 2 × 5 MB + 512 KB ditolak dari Content-Length SEBELUM dibaca; foto > 40 MP ditolak sharp.
    const batas = 10 * 1024 * 1024 + 512 * 1024;
    assert.deepEqual(kode(await ajukan("u-sla", formNoo({ nik: NIK_C, noHp: "081277770000" }).f, { "content-length": String(batas + 1) })), [413, "FOTO_TERLALU_BESAR"]);
    // Peninjau A R-A1: tanpa Content-Length (chunked; header bisa hilang di balik proxy) body kecil TETAP diproses (sampai cek principal,
    // sesudah formData) — bukan 411; body > batas diputus 413 oleh penghitung byte.
    const tanpaUkuran = (f: FormData) => sebagai("u-sla", () => m.noo.POST(new Request("http://app.test/api/form-kontrol/noo", { method: "POST", body: f }))).then(jawab);
    assert.deepEqual(kode(await tanpaUkuran(formNoo({ principle: "PRINCIPLE Z", nik: NIK_C, noHp: "081277770000" }).f)), [403, "PRINCIPAL_LUAR_CAKUPAN"]);
    assert.deepEqual(kode(await tanpaUkuran(formNoo({ nik: NIK_C, noHp: "081277770000" }, { toko: Buffer.alloc(11 * 1024 * 1024, 1) }).f)), [413, "FOTO_TERLALU_BESAR"]);
    const bom = await sharp({ create: { width: 7000, height: 6000, channels: 3, background: "#ffffff" } }).png().toBuffer();
    assert.deepEqual(kode(await ajukan("u-sla", formNoo({ nik: NIK_C, noHp: "081277770000" }, { toko: bom }).f)), [400, "FOTO_TIDAK_SAH"], "42 MP ditolak");
    assert.deepEqual(kode(await ajukan("u-sla", formNoo({ principle: "PRINCIPLE Z", nik: NIK_C, noHp: "081277770000" }).f)), [403, "PRINCIPAL_LUAR_CAKUPAN"]);
    assert.equal((await pool.query(`SELECT count(*)::int n FROM noo_toko`)).rows[0].n, 1, "semua penolakan tanpa baris");
    assert.equal((await pool.query(`SELECT count(*)::int n FROM kontrol_audit_log WHERE entity = 'noo'`)).rows[0].n, 1);
});

let ID_DUP = "", ID_B = "";

test("duplikat (owner P3): NIK atau HP sama dengan NOO belum ditolak -> 409 NOO_DUPLIKAT (pembanding tanpa NIK); ulang 'pemilik sama' + alasan -> bertanda", { skip: pgSkip }, async () => {
    // Peninjau A R3: NOO pembanding milik salesman LAIN tidak disebut (kode/toko/status) — 409 bukan oracle NIK/HP -> toko orang lain.
    const samaNik = await ajukan("u-slb", formNoo({ salesCode: "M-SLB", noHp: "081300001111" }).f);
    assert.deepEqual([samaNik.status, samaNik.body.kode, samaNik.body.pembanding, samaNik.body.lain], [409, "NOO_DUPLIKAT", [], [{ cocok: ["NIK"] }]]);
    assert.ok(!samaNik.teks.includes(KODE_A) && !samaNik.teks.includes("M-SLA"), "kode NOO/salesman lain tidak bocor");
    tanpaNik(samaNik.teks, NIK_A);
    // Nomor HP yang sama = toko yang tampak sama: Sales diberi tahu tokonya sudah diajukan (owner 29 Des 2026), baru sesudah menyatakan berbeda ditanya pemiliknya.
    const isiHp = { salesCode: "M-SLB", namaToko: "KEDAI LAIN", nik: NIK_B, noHp: "+62 812 3456 7890" }, tampakSama = await ajukan("u-slb", formNoo(isiHp).f);
    assert.deepEqual([tampakSama.status, tampakSama.body.kode, tampakSama.body.sama], [409, "TOKO_SAMA", { toko: [],
        ajuan: [{ kode: KODE_A, namaToko: "TOKO BARU A", divisi: "CABANG A", tanggal: HARI_INI, status: "menunggu_spv", milikSendiri: false }] }]);
    assert.ok(!tampakSama.teks.includes("M-SLA") && !tampakSama.teks.includes("SALES A") && !tampakSama.teks.includes("PEMILIK A"), "tanpa nama Sales dan pemilik");
    assert.equal((await ajukan("u-slb", formNoo({ ...isiHp, beda: KODE_A, alasanBeda: "singkat" }).f)).body.kode, "ALASAN_BEDA_WAJIB");
    const samaHp = await ajukan("u-slb", formNoo({ ...isiHp, beda: KODE_A, alasanBeda: "Kedai lain milik saudaranya." }).f);
    assert.deepEqual([samaHp.status, samaHp.body.lain], [409, [{ cocok: ["No. HP"] }]]);
    // NOO pembanding MILIK sendiri tetap disebut lengkap (salesman tahu tokonya sendiri).
    const milik = await ajukan("u-sla", formNoo({ namaToko: "TOKO KEDUA", noHp: "081300002222" }).f);
    assert.deepEqual([milik.status, milik.body.pembanding, milik.body.lain],
        [409, [{ kode: KODE_A, namaToko: "TOKO BARU A", status: "menunggu_spv", cocok: ["NIK"] }], []]);
    assert.deepEqual([(await ajukan("u-slb", formNoo({ salesCode: "M-SLB", pemilikSama: "ya", alasanDuplikat: "sama" }).f)).body.kode], ["ALASAN_DUPLIKAT_WAJIB"]);
    const { f, id } = formNoo({ salesCode: "M-SLB", namaToko: "TOKO BARU A CABANG 2", noHp: "081300001111", pemilikSama: "ya", alasanDuplikat: "Pemilik sama membuka toko kedua di pasar." });
    const ok = await ajukan("u-slb", f);
    assert.equal(ok.status, 201, ok.teks);
    const okRow = ok.body.row as Record<string, unknown>;
    assert.deepEqual([okRow.duplikat, okRow.duplikatDengan, okRow.alasanDuplikat], [true, null, "Pemilik sama membuka toko kedua di pasar."],
        "salesman B: tanda duplikat tanpa kode NOO salesman A");
    assert.equal((await pool.query(`SELECT duplikat_dengan FROM noo_toko WHERE id = $1`, [id])).rows[0].duplikat_dengan, KODE_A);
    ID_DUP = id;
    // NOO lain tanpa kesamaan: biasa (tanpa tanda) walau dikirim pemilikSama.
    const lain = formNoo({ salesCode: "M-SLB", namaToko: "TOKO BARU B", nik: NIK_B, noHp: "081311112222", pemilikSama: "ya", alasanDuplikat: "Siapa tahu pemiliknya sama." });
    const b = await ajukan("u-slb", lain.f);
    assert.equal(b.status, 201, b.teks);
    assert.equal((b.body.row as Record<string, unknown>).duplikatDengan, null);
    ID_B = lain.id;
});

test("cakupan per peran: daftar/rincian/foto toko — salesman miliknya, SPV/SM tim, Admin & Admin Sales semua, Manager lihat-saja & SPV lain tidak; tanpa NIK/HP di daftar", { skip: pgSkip }, async () => {
    const ids = async (u: string, q = "") => { const d = await daftar(u, q); assert.equal(d.status, 200, d.teks); tanpaNik(d.teks, NIK_A, NIK_B);
        return (d.body.rows as { id: string }[]).map((r) => r.id).sort(); };
    assert.deepEqual(await ids("u-sla"), [ID_A]);
    assert.deepEqual(await ids("u-slb"), [ID_B, ID_DUP].sort());
    assert.deepEqual(await ids("u-spva"), [ID_A]);
    assert.deepEqual(await ids("u-spvb"), [ID_B, ID_DUP].sort());
    assert.deepEqual(await ids("u-sma"), [ID_A], "SM A = tim di bawah SPV A");
    assert.deepEqual(await ids("u-admin"), [ID_A, ID_B, ID_DUP].sort());
    assert.deepEqual(await ids("u-adms", "?status=menunggu_spv"), [ID_A, ID_B, ID_DUP].sort());
    assert.deepEqual(await ids("u-mgr"), [ID_A, ID_B, ID_DUP].sort(), "Manager (preset produksi) melihat semua NOO");
    const d = await daftar("u-spva");
    const baris = (d.body.rows as Record<string, unknown>[])[0];
    for (const k of ["nik", "noHp", "nikTersamar", "namaPemilik", "namaKtp", "fotoKtp"]) assert.ok(!(k in baris), `daftar tanpa ${k}`);
    assert.equal((await daftar("u-vw")).status, 403, "form_kontrol.view saja tidak membuka daftar NOO");
    assert.equal((await daftar("u-admin")).body.selesaiTerpotong, false);
    assert.deepEqual([(await daftar("u-spva", "?salesCode=M-SLB")).body.kode], ["LUAR_CAKUPAN"]);
    assert.deepEqual([(await daftar("u-sla", "?status=hilang")).status], [400]);

    const r = await rinci("u-spva", ID_A);
    assert.equal(r.status, 200, r.teks);
    tanpaNik(r.teks, NIK_A);
    assert.equal(r.header.get("cache-control"), "private, no-store");
    assert.deepEqual([(r.body.row as Record<string, unknown>).nikTersamar, (r.body.row as Record<string, unknown>).namaKtp, r.body.saran], ["7371••••••••0012", "PEMILIK A", null]);
    const mgr = await rinci("u-mgr", ID_A);
    assert.equal(mgr.status, 200, mgr.teks);
    tanpaNik(mgr.teks, NIK_A);
    assert.deepEqual((mgr.body.row as { boleh: unknown }).boleh, { putuskan: false, tolak: false, pajak: false, ktp: false, tautkan: false, kunjungi: false }, "Manager: lihat saja");
    for (const [u, id] of [["u-spvb", ID_A], ["u-slb", ID_A], ["u-vw", ID_A], ["u-sla", ID_B]] as const) {
        assert.deepEqual([(await rinci(u, id)).status, (await rinci(u, id)).body.kode], [404, "NOO_TIDAK_ADA"], `${u} -> ${id}`);
    }
    const ft = await fotoToko("u-sla", ID_A);
    assert.deepEqual([ft.status, ft.header.get("content-type"), ft.header.get("cache-control")], [200, "image/jpeg", "private, no-store"]);
    assert.equal((await fotoToko("u-spvb", ID_A)).status, 404);
    assert.equal((await fotoToko("u-mgr", ID_A)).status, 200, "Manager melihat foto toko");
    assert.equal((await fotoToko("u-vw", ID_A)).status, 404);
    // Rincian duplikat: pembanding untuk pemutus (tanpa NIK).
    const dup = await rinci("u-spvb", ID_DUP);
    assert.deepEqual(dup.body.pembanding, { kode: KODE_A, namaToko: "TOKO BARU A", status: "menunggu_spv", salesCode: "M-SLA", alamat: "JL. CONTOH 1 CABANG A", customerNo: null });
    assert.equal((dup.body.row as Record<string, unknown>).duplikatDengan, KODE_A);
    tanpaNik(dup.teks, NIK_A);
    // Salesman pengaju (tim lain dari pembanding): tanda duplikat saja, tanpa kode/alamat/salesman NOO pembanding (peninjau A R3).
    const dupSales = await rinci("u-slb", ID_DUP);
    assert.equal(dupSales.status, 200, dupSales.teks);
    assert.deepEqual([dupSales.body.pembanding, (dupSales.body.row as Record<string, unknown>).duplikatDengan, (dupSales.body.row as Record<string, unknown>).duplikat],
        [null, null, true]);
    assert.ok(!dupSales.teks.includes(KODE_A) && !dupSales.teks.includes("M-SLA"), "kode/salesman NOO pembanding tidak bocor ke salesman B");
    assert.ok(!(await daftar("u-slb")).teks.includes(KODE_A), "daftar salesman B tanpa kode pembanding");
});

test("Lihat KTP: pengaju (menunggu), SPV tim, SM pengganti, Admin = 200 + audit SEBELUM data; Admin Sales/Manager = 403; SPV lain/Viewer = 404; tanpa audit saat ditolak", { skip: pgSkip }, async () => {
    const awal = await nAudit("lihat_ktp");
    for (const u of ["u-sla", "u-spva", "u-sma", "u-admin"]) {
        const k = await lihatKtp(u, ID_A);
        assert.equal(k.status, 200, `${u}: ${k.teks}`);
        assert.deepEqual([k.body.nik, k.body.namaKtp, k.body.kode], [NIK_A, "PEMILIK A", KODE_A]);
        assert.match(String(k.body.foto), /^data:image\/jpeg;base64,\/9j\//);
        assert.match(String(k.header.get("cache-control")), /no-store/);
    }
    assert.equal(await nAudit("lihat_ktp"), awal + 4);
    const rows = (await pool.query(`SELECT actor_id, payload FROM kontrol_audit_log WHERE entity = 'noo' AND action = 'lihat_ktp' ORDER BY created_at`)).rows;
    assert.deepEqual(rows.map((r) => r.actor_id), ["u-sla", "u-spva", "u-sma", "u-admin"]);
    for (const r of rows) assert.deepEqual(r.payload, { kode: KODE_A }, "audit hanya kode NOO (tanpa NIK/foto)");
    const ktpAdms = await lihatKtp("u-adms", ID_A);
    assert.deepEqual([ktpAdms.body.kode], ["KTP_TIDAK_BOLEH"], "Admin Sales tidak melihat KTP");
    assert.match(String(ktpAdms.body.error), /SPV dan SM salesman yang mengajukan, tim Tax, serta Admin/, "pesan 403 menyebut SPV, SM, Tax, dan Admin (peninjau A R-A3)");
    assert.deepEqual([(await lihatKtp("u-mgr", ID_A)).body.kode], ["KTP_TIDAK_BOLEH"], "Manager melihat NOO, KTP tidak (owner 13 Okt malam)");
    assert.equal((await lihatKtp("u-sma", ID_B)).status, 404, "SM A: NOO tim SM B tidak terlihat");
    assert.deepEqual([(await lihatKtp("u-spvb", ID_A)).status, (await lihatKtp("u-vw", ID_A)).status, (await lihatKtp("u-slb", ID_A)).status], [404, 404, 404]);
    for (const u of ["u-adms", "u-mgr", "u-spvb", "u-vw"]) tanpaNik((await lihatKtp(u, ID_A)).teks, NIK_A);
    assert.equal(await nAudit("lihat_ktp"), awal + 4, "penolakan tidak tercatat sebagai lihat");
});

test("keputusan: salesman/SPV lain/pengaju ditolak; tolak wajib alasan; duplikat WAJIB konfirmasi (juga CHECK DB); SM pengganti; serentak satu menang", { skip: pgSkip }, async () => {
    const kode = (j: J) => [j.status, j.body.kode ?? j.body.error];
    assert.equal((await aksi("u-sla", ID_A, { aksi: "setujui" })).status, 403, "salesman tanpa noo_setujui");
    assert.deepEqual(kode(await aksi("u-spvb", ID_A, { aksi: "setujui" })), [404, "NOO_TIDAK_ADA"]);
    assert.deepEqual(kode(await aksi("u-spva", ID_A, { aksi: "tolak", alasan: "  " })), [400, "ALASAN_WAJIB"]);
    assert.deepEqual(kode(await aksi("u-spva", ID_A, { aksi: "lain" })), [400, "AKSI_TIDAK_DIKENAL"]);
    // Owner 29 Des 2026: SPV harus memeriksa; tanpa membuka KTP dan mencentang semua butirnya tidak bisa menyetujui.
    await pool.query(`DELETE FROM kontrol_audit_log WHERE entity = 'noo' AND action = 'lihat_ktp' AND actor_id = 'u-spvb'`);
    assert.deepEqual(kode(await setujuiSaja("u-spvb", ID_DUP, { konfirmasiPemilikSama: true })), [409, "KTP_BELUM_DIBUKA"]);
    assert.equal((await lihatKtp("u-spvb", ID_DUP)).status, 200);
    for (const butir of [undefined, [], ["lokasi", "baru"]]) assert.deepEqual(kode(await aksi("u-spvb", ID_DUP, { aksi: "setujui", butir, konfirmasiPemilikSama: true })), [400, "BELUM_DIPERIKSA"]);
    // Duplikat: tanpa konfirmasi 409; DB juga menolak jalan pintas.
    assert.deepEqual(kode(await setujui("u-spvb", ID_DUP)), [409, "KONFIRMASI_DUPLIKAT_WAJIB"]);
    await assert.rejects(pool.query(`UPDATE noo_toko SET status = 'disetujui', diputuskan_oleh = 'x', diputuskan_pada = now() WHERE id = $1`, [ID_DUP]),
        /noo_toko_duplikat/);
    const dup = await setujui("u-spvb", ID_DUP, { konfirmasiPemilikSama: true });
    assert.equal(dup.status, 200, dup.teks);
    assert.deepEqual([(dup.body.row as Record<string, unknown>).status, (dup.body.row as Record<string, unknown>).duplikatDikonfirmasi], ["menunggu_tax", true]);
    // SM A menyetujui NOO tim SPV A (SPV berhalangan) — serentak dengan tolak SPV A: satu menang. Baris DIKUNCI koneksi lain sampai kedua
    // keputusan terbukti menunggu kunci itu, lalu dilepas -> keduanya benar-benar bersaing (peninjau A S1; tanpa kunci baris DAN tanpa UPDATE
    // bersyarat status = 200/200 + dua jejak).
    const [x, y] = await denganKunciBaris(ID_A, () => [setujui("u-sma", ID_A), aksi("u-spva", ID_A, { aksi: "tolak", alasan: "Lokasi tidak sesuai foto." })]);
    assert.deepEqual([x.status, y.status].sort(), [200, 409]);
    const kalah = x.status === 409 ? x : y;
    assert.equal(kalah.body.kode, "SUDAH_DIPUTUSKAN");
    const st = (await pool.query(`SELECT status, diputuskan_oleh, alasan_tolak FROM noo_toko WHERE id = $1`, [ID_A])).rows[0];
    if (st.status === "ditolak") {
        // tolak menang: kembalikan skenario dengan NOO baru yang disetujui SM.
        assert.deepEqual([st.diputuskan_oleh, st.alasan_tolak], ["u-spva", "Lokasi tidak sesuai foto."]);
        await pool.query(`UPDATE noo_toko SET status = 'menunggu_tax', alasan_tolak = NULL, ditolak_tahap = NULL, ditolak_oleh_nama = NULL, ditolak_pada = NULL, diputuskan_oleh = 'u-sma', diputuskan_oleh_nama = 'SM A (SM)' WHERE id = $1`, [ID_A]);
    } else {
        assert.deepEqual([st.status, st.diputuskan_oleh], ["menunggu_tax", "u-sma"]);
    }
    assert.equal(await nAudit("setujui", ID_A) + await nAudit("tolak", ID_A), 1, "satu jejak keputusan");
    const jejak = (await pool.query(`SELECT payload FROM kontrol_audit_log WHERE entity = 'noo' AND action IN ('setujui', 'tolak') AND entity_id = $1`, [ID_A])).rows[0].payload;
    assert.ok(!JSON.stringify(jejak).includes(NIK_A) && !("alasan" in jejak), "audit keputusan tanpa NIK/isi alasan");
    // Sesudah diputuskan: pengaju tidak lagi melihat KTP; SPV tim masih.
    assert.equal((await lihatKtp("u-sla", ID_A)).body.kode, "KTP_TIDAK_BOLEH");
    assert.equal((await lihatKtp("u-spva", ID_A)).status, 200);
    // Tolak NOO B oleh SPV B dengan alasan.
    const t = await aksi("u-spvb", ID_B, { aksi: "tolak", alasan: "Toko ternyata cabang pelanggan lama." });
    assert.deepEqual([t.status, (t.body.row as Record<string, unknown>).status, (t.body.row as Record<string, unknown>).alasanTolak], [200, "ditolak", "Toko ternyata cabang pelanggan lama."]);
    assert.deepEqual(kode(await setujui("u-admin", ID_B)), [409, "SUDAH_DIPUTUSKAN"]);
});

test("NIK dari NOO ditolak boleh dipakai lagi tanpa tanda; Admin tidak bisa menggantikan SPV; pengaju tak memutuskan sendiri", { skip: pgSkip }, async () => {
    const { f, id } = formNoo({ salesCode: "M-SLC", principle: "CABANG A", namaToko: "TOKO BARU C", nik: NIK_B, noHp: "081311112222" });
    const c = await ajukan("u-slc", f);
    assert.equal(c.status, 201, c.teks);
    assert.equal((c.body.row as Record<string, unknown>).duplikatDengan, null, "NOO B ditolak tidak dihitung ganda");
    assert.deepEqual(tolakHalus(await setujui("u-admin", id)), [403, "BUKAN_PEMUTUS"]);
    assert.equal((await aksi("u-slc", id, { aksi: "tolak", alasan: "Dicoba Sales." })).status, 403);
    // Sales tanpa SPV aktif: Admin melihat jalan keluarnya (menolak), jadi pengajuan tidak tertahan selamanya.
    const boleh = ((await rinci("u-admin", id)).body.row as { boleh: Record<string, boolean> }).boleh;
    assert.deepEqual([boleh.putuskan, boleh.tolak], [false, true]);
    const { f: f2, id: id2 } = formNoo({ salesCode: "M-SLC", principle: "CABANG A", namaToko: "KEDAI TANPA ATASAN", nik: "7371090909090013", noHp: "081355556666" });
    assert.equal((await ajukan("u-slc", f2)).status, 201);
    assert.equal((await aksi("u-admin", id2, { aksi: "tolak", alasan: "Sales belum punya SPV." })).status, 200);
    const s = await setujui("u-spva", id);
    assert.equal(s.status, 200, s.teks);
    assert.equal((await pool.query(`SELECT diputuskan_oleh FROM noo_toko WHERE id = $1`, [id])).rows[0].diputuskan_oleh, "u-spva");
});

test("tahap Tax: KTP wajib dibuka dulu, semua butir dicentang, NIK dicari di Accurate; salah ketik dibetulkan tanpa nilainya di audit; tolak = kembali ke Sales", { skip: pgSkip }, async () => {
    const isi = { aksi: "setujui_tax", butir: BUTIR_TAX, nik: NIK_A, namaKtp: "PEMILIK A", alamatKtp: "JL. KTP 1" };
    const antre = (await daftar("u-tax")).body.rows as { id: string; status: string }[];
    assert.ok(antre.some((r) => r.id === ID_A) && antre.every((r) => r.status !== "menunggu_spv"), "Tax hanya melihat yang sudah lolos SPV");
    assert.ok(!antre.some((r) => r.id === ID_B), "yang ditolak SPV tidak sampai ke Tax");
    for (const u of ["u-spva", "u-admin", "u-mgr"]) assert.equal((await aksi(u, ID_A, isi)).status, 403, `${u} bukan Tax`);
    assert.deepEqual(tolakHalus(await aksi("u-tax", ID_A, isi)), [409, "KTP_BELUM_DIBUKA"]);
    const k = await lihatKtp("u-tax", ID_A);
    assert.deepEqual([k.status, k.body.nik, k.body.alamatKtp], [200, NIK_A, "JL. KTP 1"]);
    assert.deepEqual(tolakHalus(await aksi("u-tax", ID_A, { ...isi, butir: ["cocok"] })), [400, "BELUM_DIPERIKSA"]);
    assert.deepEqual(tolakHalus(await aksi("u-tax", ID_A, { ...isi, nik: "123" })), [400, "NIK_TIDAK_SAH"]);
    // Accurate tidak terbaca = belum bisa dinyatakan aman.
    acc.ulah = "mati";
    assert.deepEqual(tolakHalus(await aksi("u-tax", ID_A, isi)), [503, "ACCURATE_TIDAK_TERBACA"]);
    acc.ulah = "normal";
    // KTP yang ternyata milik pelanggan lain, padahal Sales belum menyatakan pemiliknya sama.
    acc.pelanggan.push({ id: 90, customerNo: "C-300090-CBB", name: "TOKO PEMILIK LAIN {C-300090}", npwpNo: NIK_C, mobilePhone: "" });
    const pakai = await aksi("u-tax", ID_A, { ...isi, nik: NIK_C });
    assert.deepEqual(tolakHalus(pakai), [409, "KTP_DIPAKAI_TOKO_LAIN"]);
    assert.match(String(pakai.body.error), /TOKO PEMILIK LAIN \(C-300090\)/);
    tanpaNik(pakai.teks, NIK_A, NIK_C);
    const ok = await aksi("u-tax", ID_A, { ...isi, alamatKtp: "JL. KTP 1 RT 2" });
    assert.equal(ok.status, 200, ok.teks);
    tanpaNik(ok.teks, NIK_A);
    assert.deepEqual((await pool.query(`SELECT status, alamat_ktp, pajak_oleh FROM noo_toko WHERE id = $1`, [ID_A])).rows[0], { status: "disetujui", alamat_ktp: "JL. KTP 1 RT 2", pajak_oleh: "u-tax" });
    const catatan = (await pool.query(`SELECT payload FROM kontrol_audit_log WHERE entity = 'noo' AND action = 'setujui_tax' AND entity_id = $1`, [ID_A])).rows;
    assert.deepEqual([catatan.length, catatan[0].payload.dibetulkan], [1, ["alamatKtp"]]);
    assert.ok(!JSON.stringify(catatan).includes(NIK_A) && !JSON.stringify(catatan).includes("KTP 1"), "audit tanpa isi KTP");
    assert.deepEqual(tolakHalus(await aksi("u-tax", ID_A, isi)), [409, "SUDAH_DIPUTUSKAN"]);
    // ID_DUP: Sales sudah menyatakan pemiliknya sama dan SPV mengesahkan, jadi KTP yang sama boleh.
    const dup = await setujuiTax(ID_DUP);
    assert.equal(dup.status, 200, dup.teks);
    // Ditolak Tax: Sales melihat alasannya dan tahapnya.
    const { f, id } = formNoo({ salesCode: "M-SLC", principle: "CABANG A", namaToko: "WARUNG E", nik: "7371080808080011", noHp: "081322223333" });
    assert.equal((await ajukan("u-slc", f)).status, 201);
    assert.equal((await setujui("u-spva", id)).status, 200);
    assert.deepEqual(tolakHalus(await aksi("u-tax", id, { aksi: "tolak_tax", alasan: "" })), [400, "ALASAN_WAJIB"]);
    assert.equal((await aksi("u-tax", id, { aksi: "tolak_tax", alasan: "Foto KTP buram, ambil ulang." })).status, 200);
    const milik = ((await daftar("u-slc")).body.rows as Record<string, unknown>[]).find((r) => r.id === id)!;
    assert.deepEqual([milik.status, milik.alasanTolak, milik.ditolakTahap], ["ditolak", "Foto KTP buram, ambil ulang.", "tax"]);
});

test("tautkan (HANYA grup Admin): hanya disetujui; pelanggan ada, aktif, cabang sama, sekali; serentak satu menang; saran + cari; SPV/Admin Sales/Manager 403", { skip: pgSkip }, async () => {
    const kode = (j: J) => [j.status, j.body.kode ?? j.body.error];
    // ID_A dan ID_DUP sudah lolos Tax (uji sebelumnya). Pelanggan yang mirip baru masuk sekarang, sesudah pengajuannya.
    await pool.query(`INSERT INTO customer (id, "customerNo", name, alamat, branch_id, branch_name, category_name, suspended, synced_at) VALUES
        (11, 'C-200011-CBA', 'TOKO BARU A', 'JL. CONTOH 1', 201, 'CABANG A', 'TT', false, now() - interval '1 day'),
        (12, 'C-200012-CBA', 'TOKO BARU NONAKTIF', NULL, 201, 'CABANG A', 'TT', true, now() - interval '1 day'),
        (13, 'C-200013-CBB', 'TOKO BARU A', NULL, 202, 'CABANG B', 'TT', false, now() - interval '1 day'),
        (14, 'C-200014-CBA', 'TOKO LAIN SEKALI', NULL, 201, 'CABANG A', 'TT', false, now() - interval '1 day'),
        (15, 'C-200015-CBA', 'TOKO BARU C', NULL, 201, 'CABANG A', 'TT', false, now() - interval '1 day')`);
    // Pelanggan lama (masuk sync SEBELUM NOO diajukan) tidak disarankan otomatis; yang masuk/berubah sesudahnya (= didaftarkan Admin) disarankan.
    assert.deepEqual((await rinci("u-admin", ID_A)).body.saran, []);
    assert.equal((await rinci("u-adms", ID_A)).body.saran, null, "Admin Sales tanpa saran penautan");
    await pool.query(`UPDATE customer SET synced_at = now() WHERE id IN (11, 12, 13, 14)`);
    const r = await rinci("u-admin", ID_A);
    const saran = r.body.saran as { id: number; customerNo: string; skor: number }[];
    assert.equal(saran[0]?.customerNo, "C-200011-CBA", "nama + alamat paling mirip, cabang sama");
    assert.ok(!saran.some((s) => s.customerNo === "C-200012-CBA" || s.customerNo === "C-200013-CBB"), "tanpa suspended / cabang lain");
    const cari = await rinci("u-admin", ID_A, "?cari=lain sekali");
    assert.deepEqual((cari.body.saran as { customerNo: string }[]).map((s) => s.customerNo), ["C-200014-CBA"]);
    // Owner 13 Okt malam: HANYA grup Admin (form_kontrol.noo_tautkan); form_kontrol.manage milik Admin Sales/Manager tidak cukup.
    for (const u of ["u-spva", "u-adms", "u-mgr"]) assert.equal((await aksi(u, ID_A, { aksi: "tautkan", customerId: 11 })).status, 403, `${u} tidak menautkan`);
    assert.equal((await pool.query(`SELECT status FROM noo_toko WHERE id = $1`, [ID_A])).rows[0].status, "disetujui");
    assert.deepEqual(kode(await aksi("u-admin", ID_A, { aksi: "tautkan", customerId: 13 })), [409, "CABANG_BERBEDA"]);
    assert.deepEqual(kode(await aksi("u-admin", ID_A, { aksi: "tautkan", customerId: 12 })), [409, "PELANGGAN_NONAKTIF"]);
    assert.deepEqual(kode(await aksi("u-admin", ID_A, { aksi: "tautkan", customerId: 999 })), [404, "PELANGGAN_TIDAK_DITEMUKAN"]);
    assert.deepEqual(kode(await aksi("u-admin", ID_A, { aksi: "tautkan", customerId: "11" })), [400, "INPUT_TIDAK_VALID"]);
    assert.deepEqual(kode(await aksi("u-admin", ID_B, { aksi: "tautkan", customerId: 11 })), [409, "BELUM_DISETUJUI"], "ditolak tidak ditautkan");
    // Dua penautan serentak NOO yang sama dengan baris dikunci koneksi lain: satu 200, satu 409, satu jejak (peninjau A S1).
    const [p, q] = await denganKunciBaris(ID_A, () => [aksi("u-admin", ID_A, { aksi: "tautkan", customerId: 11 }), aksi("u-admin", ID_A, { aksi: "tautkan", customerId: 11 })]);
    assert.deepEqual([p.status, q.status].sort(), [200, 409], `${p.teks} | ${q.teks}`);
    const ok = p.status === 200 ? p : q;
    assert.equal((p.status === 409 ? p : q).body.kode, "SUDAH_TERDAFTAR");
    assert.deepEqual([(ok.body.row as Record<string, unknown>).status, (ok.body.row as Record<string, unknown>).customerNo], ["terdaftar", "C-200011-CBA"]);
    assert.deepEqual(kode(await aksi("u-admin", ID_A, { aksi: "tautkan", customerId: 11 })), [409, "SUDAH_TERDAFTAR"]);
    assert.deepEqual(kode(await aksi("u-admin", ID_DUP, { aksi: "tautkan", customerId: 11 })), [409, "PELANGGAN_SUDAH_TERTAUT"]);
    const t = (await pool.query(`SELECT payload FROM kontrol_audit_log WHERE entity = 'noo' AND action = 'tautkan'`)).rows;
    assert.deepEqual(t.map((x) => x.payload), [{ kode: KODE_A, customerId: 11, customerNo: "C-200011-CBA" }]);
    // Pelanggan yang sudah tertaut tidak lagi disarankan.
    const s2 = await rinci("u-admin", ID_DUP, "?cari=TOKO BARU");
    assert.ok(!(s2.body.saran as { customerNo: string }[]).some((s) => s.customerNo === "C-200011-CBA"));
});

test("ORDER NOO ditolak 409 berkode (tidak order + alasan tetap); pelanggan biasa tidak terpengaruh; NOO keluar dari konfirmasi JKS", { skip: pgSkip }, async () => {
    const status = (custCode: string, s: string, alasan: string | null = null) => sebagai("u-sla", () => m.ao.POST(req("/api/form-kontrol/ao-control", "POST",
        { salesCode: "M-SLA", custCode, principle: "PRINCIPLE A", date: HARI_INI, status: s, noOrderReasonCode: alasan }))).then(jawab);
    const o = await status(KODE_A, "ordered");
    assert.deepEqual([o.status, o.body.kode], [409, "NOO_BELUM_TERDAFTAR"]);
    assert.match(String(o.body.error), /C-200011-CBA/, "sesudah terdaftar: arahkan ke kode pelanggan");
    assert.deepEqual([(await status(KODE_A, "active")).status], [409]);
    assert.equal((await status(KODE_A, "not_order", "R01")).status, 200);
    // Pelanggan Accurate biasa (kunjungan luar rute berkode pelanggan) tetap bisa ORDER.
    const t = await jawab(await sebagai("u-sla", () => m.luar.POST(req("/api/form-kontrol/luar-rute", "POST",
        { salesCode: "M-SLA", principle: "PRINCIPLE A", date: HARI_INI, customerNo: "C-200014-CBA", alasan: "TOKO_MINTA" }))));
    assert.equal(t.status, 201, t.teks);
    assert.equal((await status("C-200014-CBA", "ordered")).status, 200, "pelanggan biasa tidak terpengaruh");
    assert.equal((await pool.query(`SELECT count(*)::int n FROM ao_control_daily WHERE cust_code = $1 AND status IN ('ordered', 'active')`, [KODE_A])).rows[0].n, 0);
    // Laporan harian: NOO tidak ditawarkan masuk JKS; konfirmasi langsung ditolak.
    const d = await jawab(await sebagai("u-sla", () => m.luar.GET(req(`/api/form-kontrol/luar-rute?${new URLSearchParams({ salesCode: "M-SLA", date: HARI_INI })}`))));
    assert.ok(!(d.body.rows as { custCode: string }[]).some((r) => r.custCode === KODE_A), "NOO tidak di daftar konfirmasi JKS");
    const idK = (await pool.query(`SELECT id FROM kunjungan_luar_rute WHERE cust_code = $1`, [KODE_A])).rows[0].id;
    const k = await jawab(await sebagai("u-sla", () => m.konf.POST(req("/api/form-kontrol/luar-rute/konfirmasi", "POST",
        { id: idK, salesCode: "M-SLA", keputusan: "jks", hari: "Senin", mingguPattern: "all" }))));
    assert.deepEqual([k.status, k.body.kode], [409, "NOO_BELUM_TERDAFTAR"]);
    assert.equal((await pool.query(`SELECT count(*)::int n FROM jks_master WHERE cust_code = $1`, [KODE_A])).rows[0].n, 0);
    // Dashboard SPV: kunjungan NOO bernama tokonya.
    const spv = await jawab(await sebagai("u-spva", () => m.spv.GET(req(`/api/form-kontrol/spv-dashboard?date=${HARI_INI}`))));
    const v = (spv.body.rows as { salesCode: string; visits: { custCode: string; custName: string; luarRute: boolean }[] }[]).find((r) => r.salesCode === "M-SLA")!.visits
        .find((x) => x.custCode === KODE_A);
    assert.deepEqual([v?.custName, v?.luarRute], ["TOKO BARU A", true]);
});

test("kunjungi ulang: pemilik (menunggu/disetujui) hari ini, sama = baris sama, sesudah batal = baris baru; terdaftar/ditolak/orang lain ditolak", { skip: pgSkip }, async () => {
    const { f, id } = formNoo({ salesCode: "M-SLA", namaToko: "TOKO BARU D", nik: "7371040404040078", noHp: "081355556666" });
    assert.equal((await ajukan("u-sla", f)).status, 201);
    const kode = (await pool.query(`SELECT kode FROM noo_toko WHERE id = $1`, [id])).rows[0].kode as string;
    const sama = await aksi("u-sla", id, { aksi: "kunjungi", principle: "PRINCIPLE A" });
    assert.deepEqual([sama.status, sama.body.baru], [200, false]);
    const idK = (sama.body.row as { id: string }).id;
    const b = await jawab(await sebagai("u-sla", () => m.batal.POST(req("/api/form-kontrol/luar-rute/batal", "POST", { id: idK }))));
    assert.equal(b.status, 200, b.teks);
    const baru = await aksi("u-sla", id, { aksi: "kunjungi", principle: "PRINCIPLE A" });
    assert.deepEqual([baru.status, baru.body.baru], [201, true]);
    assert.equal((await pool.query(`SELECT count(*)::int n FROM kunjungan_luar_rute WHERE cust_code = $1 AND dibatalkan_pada IS NULL`, [kode])).rows[0].n, 1);
    const g = (j: J) => [j.status, j.body.kode];
    assert.deepEqual(g(await aksi("u-sla", ID_A, { aksi: "kunjungi", principle: "PRINCIPLE A" })), [409, "SUDAH_TERDAFTAR"]);
    assert.deepEqual(g(await aksi("u-slb", ID_B, { aksi: "kunjungi", principle: "PRINCIPLE A" })), [409, "NOO_DITOLAK"]);
    assert.deepEqual(g(await aksi("u-slc", id, { aksi: "kunjungi", principle: "CABANG A" })), [404, "NOO_TIDAK_ADA"]);
    assert.deepEqual(g(await aksi("u-spva", id, { aksi: "kunjungi", principle: "PRINCIPLE A" })), [403, "BUKAN_PEMILIK"]);
    assert.deepEqual(g(await aksi("u-sla", id, { aksi: "kunjungi", principle: "PRINCIPLE Z" })), [403, "PRINCIPAL_LUAR_CAKUPAN"]);
});

test("R4 kartu rute NOO: nooStatus + alasan tolak ikut baris rute lewat SATU query noo_toko; toko ditolak TETAP di rute; pelanggan biasa tanpa tanda; tanpa data pribadi", { skip: pgSkip }, async () => {
    const rute = async (u: string, salesCode: string, principle = "PRINCIPLE A", date = HARI_INI) => jawab(await sebagai(u, () => m.ao.GET(req(`/api/form-kontrol/ao-control?${new URLSearchParams({
        salesCode, principle, date })}`))));
    type Kartu = { custCode: string; luarRute: boolean; nooStatus: string | null; nooAlasanTolak: string | null };
    const kodeD = (await pool.query(`SELECT kode FROM noo_toko WHERE nama_toko = 'TOKO BARU D'`)).rows[0].kode as string;
    const kodeB = (await pool.query(`SELECT kode FROM noo_toko WHERE id = $1`, [ID_B])).rows[0].kode as string;
    // Pelanggan biasa luar rute (C-200014-CBA ditambah di uji ORDER NOO) membuktikan baris non-NOO tidak ikut ditandai.
    // Hitung query yang menyentuh noo_toko selama SATU muat rute: dua baris NOO di rute M-SLA (terdaftar, menunggu_spv) harus tetap = 1 query (bukan N+1).
    const pool2 = m.dbMod.pool as unknown as { query: (...a: unknown[]) => unknown };
    const asli = pool2.query;
    let nQuery = 0;
    pool2.query = function (this: unknown, ...a: unknown[]) {
        const q = a[0] as { text?: string } | string;
        if (String(typeof q === "string" ? q : q?.text).includes('"noo_toko"')) nQuery++;
        return asli.apply(this, a);
    };
    let a: J;
    try { a = await rute("u-sla", "M-SLA"); } finally { pool2.query = asli; }
    assert.equal(a.status, 200, a.teks);
    const kartuA = new Map((a.body.rows as Kartu[]).map((r) => [r.custCode, r]));
    assert.deepEqual([kartuA.get(KODE_A)?.nooStatus, kartuA.get(KODE_A)?.nooAlasanTolak], ["terdaftar", null]);
    assert.deepEqual([kartuA.get(kodeD)?.nooStatus, kartuA.get(kodeD)?.nooAlasanTolak], ["menunggu_spv", null]);
    assert.deepEqual([kartuA.get("C-200014-CBA")?.luarRute, kartuA.get("C-200014-CBA")?.nooStatus, kartuA.get("C-200014-CBA")?.nooAlasanTolak], [true, null, null],
        "pelanggan biasa: tanpa status NOO");
    assert.equal(nQuery, 1, `status NOO dicari dengan satu query per muat rute (dapat ${nQuery})`);
    // Ditolak SPV: kunjungan hari itu TETAP di rute (sudah terjadi), kini bertanda + alasan.
    const b = await rute("u-slb", "M-SLB");
    const kartuB = (b.body.rows as Kartu[]).find((r) => r.custCode === kodeB);
    assert.deepEqual([kartuB?.luarRute, kartuB?.nooStatus, kartuB?.nooAlasanTolak], [true, "ditolak", "Toko ternyata cabang pelanggan lama."]);
    // Lapis kedua (salesCode): baris rute M-SLA yang kebetulan berkode NOO milik salesman LAIN (M-SLB, ditolak + beralasan) TIDAK ikut terbawa
    // statusnya/alasan tolaknya. Kode NOO unik, jadi baris rute ini disisipkan langsung (data rusak/ulah) — tanpa saringan salesCode status B bocor ke A.
    await pool.query(`INSERT INTO kunjungan_luar_rute (id, sales_code, principle, tanggal, cust_code, cust_name, dibuat_oleh)
        VALUES ('klr-r4-lain', 'M-SLA', 'PRINCIPLE A', $1, $2, 'TOKO ORANG LAIN', 'u-sla')`, [HARI_INI, kodeB]);
    try {
        const silang = (await rute("u-sla", "M-SLA")).body.rows as Kartu[];
        const kartuSilang = silang.find((r) => r.custCode === kodeB);
        assert.deepEqual([kartuSilang?.luarRute, kartuSilang?.nooStatus, kartuSilang?.nooAlasanTolak], [true, null, null],
            "NOO milik salesman lain tidak ikut terbawa ke rute salesman ini");
    } finally {
        await pool.query(`DELETE FROM kunjungan_luar_rute WHERE id = 'klr-r4-lain'`);
    }
    // Privasi: tak ada NIK/HP/nama pemilik/nama berkas foto di muatan rute, dan baris NOO tidak membawa kolom pribadi.
    const foto = (await pool.query(`SELECT foto_toko, foto_ktp FROM noo_toko`)).rows.flatMap((r) => [r.foto_toko, r.foto_ktp]) as string[];
    for (const teks of [a.teks, b.teks]) {
        tanpaNik(teks, NIK_A, NIK_B);
        for (const rahasia of ["081234567890", "0812-3456-7890", "PEMILIK A", ...foto]) assert.ok(!teks.includes(rahasia), `data pribadi bocor di rute: ${rahasia}`);
    }
    for (const kolom of ["nik", "noHp", "fotoKtp", "fotoToko", "namaPemilik", "namaKtp"]) assert.ok(!(kolom in (kartuB as object)), `kolom ${kolom} ada di baris rute`);
    // Tanpa baris NOO di rute: tidak ada query noo_toko sama sekali.
    nQuery = 0;
    pool2.query = function (this: unknown, ...x: unknown[]) {
        const q = x[0] as { text?: string } | string;
        if (String(typeof q === "string" ? q : q?.text).includes('"noo_toko"')) nQuery++;
        return asli.apply(this, x);
    };
    // Pilot JKS 21 Des 2026: principal yang diminta harus milik salesman itu (divisi Accurate-nya atau JKS-nya). M-SLC = divisi CABANG A tanpa JKS;
    // tanggal lampau = rute kosong (pengajuan NOO-nya hari ini).
    try { assert.equal((await rute("u-slc", "M-SLC", "CABANG A", "2026-01-05")).status, 200); } finally { pool2.query = asli; }
    assert.equal((await rute("u-slc", "M-SLC")).status, 403, "principal milik salesman lain ditolak");
    assert.equal(nQuery, 0, "rute tanpa baris NOO tidak menyentuh noo_toko");
});

test("serentak: dua pengajuan NIK sama -> satu 201, satu 409 NOO_DUPLIKAT (kunci advisory); berkas yang kalah dibuang", { skip: pgSkip }, async () => {
    const nik = "7371050505050090";
    const sebelum = (await pool.query(`SELECT count(*)::int n FROM noo_toko`)).rows[0].n;
    const berkasAwal = (await readdir(NOO_DIR)).length;
    const [x, y] = await Promise.all([
        ajukan("u-sla", formNoo({ namaToko: "SINAR PAGI", nik, noHp: "081366667777" }).f),
        ajukan("u-slc", formNoo({ salesCode: "M-SLC", principle: "CABANG A", namaToko: "KEDAI SORE", nik, noHp: "081388889999" }).f),
    ]);
    assert.deepEqual([x.status, y.status].sort(), [201, 409]);
    assert.equal((x.status === 409 ? x : y).body.kode, "NOO_DUPLIKAT");
    assert.equal((await pool.query(`SELECT count(*)::int n FROM noo_toko`)).rows[0].n, sebelum + 1);
    assert.equal((await readdir(NOO_DIR)).length, berkasAwal + 2, "hanya 2 foto pemenang yang tertinggal; foto pengajuan yang kalah di-unlink");
});

test("foto kedua gagal ditulis (ENOSPC) -> foto pertama yang sudah tertulis DIBUANG, tanpa baris/audit (peninjau A R2)", { skip: pgSkip }, async () => {
    const cek = m.aturan.periksaIsianNoo((k) => ({ ...ISIAN, nik: "7371060606060012", noHp: "081344445555", lat: "-4.2", alamat: "JL. TERPISAH", namaToko: "GERAI FOTO" } as Record<string, string>)[k]);
    assert.ok("isian" in cek);
    const tertulis: string[] = [];
    let panggil = 0;
    const tulisRusak = async (isi: Buffer) => {
        if (++panggil === 2) throw Object.assign(new Error("ENOSPC tiruan"), { code: "ENOSPC" });
        const nama = `${randomUUID()}.jpg`;
        await writeFile(path.join(NOO_DIR, nama), isi, { flag: "wx" });
        tertulis.push(nama);
        return nama;
    };
    const id = randomUUID();
    await assert.rejects(m.lib.buatNoo({ id, salesCode: "M-SLA", salesName: "SALES A", principle: "PRINCIPLE A", tanggal: HARI_INI, branchId: 201,
        branchName: "CABANG A", isian: cek.isian, fotoToko: JPEG, fotoKtp: JPEG, duplikat: null, beda: null, acc: null, aktorId: "u-sla", aktorNama: "Sales A" }, tulisRusak), /ENOSPC/);
    assert.deepEqual([panggil, tertulis.length], [2, 1]);
    await assert.rejects(stat(path.join(NOO_DIR, tertulis[0])), "foto toko yang sudah tertulis dibuang");
    assert.equal((await pool.query(`SELECT count(*)::int n FROM noo_toko WHERE id = $1`, [id])).rows[0].n, 0);
    assert.equal(await nAudit("buat", id), 0);
});

test("antrean aktif TIDAK terpotong: 301 NOO selesai yang lebih baru tidak menyembunyikan NOO disetujui lama; selesai dibatasi 300 + selesaiTerpotong (peninjau A T1)", { skip: pgSkip }, async () => {
    const lama = randomUUID();
    await pool.query(`INSERT INTO noo_toko (id, kode, sales_code, principle, branch_id, branch_name, tanggal, nama_toko, nama_pemilik, alamat, no_hp, nik,
            nama_ktp, foto_ktp, foto_toko, lat, lng, akurasi, status, dibuat_oleh, dibuat_pada, diputuskan_oleh, diputuskan_pada)
        VALUES ($1, 'NOO-LAMA0001', 'M-SLA', 'PRINCIPLE A', 201, 'CABANG A', '2026-10-01', 'TOKO LAMA A', 'PEMILIK A', 'JL. CONTOH 9', '081377770001',
            '7371090909090001', 'PEMILIK A', gen_random_uuid() || '.jpg', gen_random_uuid() || '.jpg', -5.1, 119.4, 10, 'disetujui', 'u-sla',
            now() - interval '10 days', 'u-spva', now() - interval '9 days')`, [lama]);
    await pool.query(`INSERT INTO noo_toko (id, kode, sales_code, principle, branch_id, branch_name, tanggal, nama_toko, nama_pemilik, alamat, no_hp, nik,
            nama_ktp, foto_ktp, foto_toko, lat, lng, akurasi, status, dibuat_oleh, dibuat_pada, diputuskan_oleh, diputuskan_pada, alasan_tolak)
        SELECT gen_random_uuid(), 'NOO-T' || lpad(i::text, 7, '0'), 'M-SLA', 'PRINCIPLE A', 201, 'CABANG A', '2026-10-13', 'TOKO TOLAK ' || i, 'PEMILIK A',
            'JL. CONTOH 9', '0813' || lpad(i::text, 8, '0'), '73719' || lpad(i::text, 11, '0'), 'PEMILIK A', gen_random_uuid() || '.jpg',
            gen_random_uuid() || '.jpg', -5.1, 119.4, 10, 'ditolak', 'u-sla', now() + i * interval '1 second', 'u-spva', now(), 'Uji antrean.'
        FROM generate_series(1, 301) i`);
    try {
        for (const u of ["u-admin", "u-spva", "u-sla"]) {
            const d = await daftar(u);
            assert.equal(d.status, 200, d.teks);
            const rows = d.body.rows as { id: string; status: string }[];
            assert.ok(rows.some((r) => r.id === lama), `${u}: NOO disetujui lama tetap di antrean`);
            assert.equal(rows.filter((r) => r.status === "ditolak").length, 300, `${u}: selesai dibatasi 300`);
            assert.equal(d.body.selesaiTerpotong, true, `${u}: tanda terpotong`);
        }
        const aktif = await daftar("u-admin", "?status=menunggu_spv,disetujui");
        assert.equal(aktif.body.selesaiTerpotong, false);
        assert.ok((aktif.body.rows as { id: string }[]).some((r) => r.id === lama));
    } finally {
        await pool.query(`DELETE FROM noo_toko WHERE kode LIKE 'NOO-T%' OR id = $1`, [lama]);
    }
});

// =========================================================================== toko yang sama, pendaftaran ke Accurate, toko divisi lain (owner 29 Des 2026)

const satuBaris = async <T = Record<string, unknown>>(q: string, isi: unknown[] = []) => (await pool.query(q, isi)).rows[0] as T;
const tua = () => pool.query(`UPDATE accurate_write_attempt SET updated_at = now() - interval '5 minutes' WHERE operation = 'customer/save'`);
/** Pengajuan yang sudah lolos SPV dan Tax, tinggal didaftarkan Admin. */
async function siapDaftar(o: Record<string, string>) {
    const { f, id } = formNoo({ salesCode: "M-SLA", ...o }), a = await ajukan("u-sla", f);
    assert.equal(a.status, 201, a.teks);
    assert.equal((await setujui("u-spva", id)).status, 200);
    const t = await setujuiTax(id);
    assert.equal(t.status, 200, t.teks);
    return id;
}
const ISI_ADMIN = { aksi: "daftarkan", nama: "Sinar Kenari", alamat: "Jl. Kenari 5", kota: "MAKASSAR", tipe: "TT", termin: "net 10", golongan: null, wilayah: null };
const diAccurate = (kode: string) => acc.pelanggan.filter((c) => String(c.customerNo).startsWith(kode));

test("periksa: toko yang sudah terdaftar langsung ditunjukkan (divisi sendiri atau divisi lain), begitu juga yang sedang diajukan Sales lain; tanpa data pribadi", { skip: pgSkip }, async () => {
    await pool.query(`INSERT INTO customer (id, "customerNo", name, alamat, branch_id, branch_name, category_name, suspended) VALUES
        (31, 'C-MEL001-CBA', 'MELATI JAYA {C-MEL001}', 'JL. ANGGREK 7', 201, 'CABANG A', 'TT', false), (32, 'C-MEL001-CBB', 'MELATI JAYA {C-MEL001}', 'JL. ANGGREK 7', 202, 'CABANG B', 'TT', false),
        (33, 'C-DUR002-CBB', 'DURIAN MONTONG {C-DUR002}', 'JL. NANGKA 9', 202, 'CABANG B', 'TT', false)`);
    const cari = async (u: string, salesCode: string, o: Record<string, unknown>) => jawab(await sebagai(u, () => m.periksa.POST(req("/api/form-kontrol/noo/periksa", "POST",
        { salesCode, namaToko: "TOKO UJI", alamat: "JL. LAIN 1", kota: "MAKASSAR", noHp: "081300009999", lat: -3.9, lng: 119.4327, akurasi: 10, ...o }))));
    const kosong = await cari("u-sla", "M-SLA", {});
    assert.deepEqual([kosong.status, kosong.body.toko, kosong.body.ajuan], [200, [], []]);
    const milik = await cari("u-sla", "M-SLA", { namaToko: "Toko Melati Jaya", alamat: "Jalan Anggrek No 7" });
    assert.deepEqual(milik.body.toko, [{ kode: "C-MEL001", nama: "MELATI JAYA", alamat: "JL. ANGGREK 7", sebab: ["namanya sama", "alamatnya mirip"], divisi: ["CABANG A", "CABANG B"], disini: { customerNo: "C-MEL001-CBA", aktif: true } }]);
    const lain = await cari("u-sla", "M-SLA", { namaToko: "DURIANMONTONG", alamat: "NANGKA 9" });
    assert.deepEqual((lain.body.toko as { kode: string; divisi: string[]; disini: unknown }[]).map((t) => [t.kode, t.divisi, t.disini]), [["C-DUR002", ["CABANG B"], null]]);
    // Nomor HP yang dikonfirmasi Sales di aplikasi, dan nomor HP di Accurate, sama-sama menunjuk tokonya.
    await pool.query(`INSERT INTO toko_telepon (id, kode_toko, cust_code, sales_code, principle, tanggal, status, nomor, oleh, oleh_nama, pada) VALUES (gen_random_uuid(), 'C-DUR002', 'C-DUR002', 'M-SLB', 'PRINCIPLE A', '2026-12-01', 'ganti', '081300008888', 'u-slb', 'Sales B', now())`);
    assert.deepEqual(((await cari("u-sla", "M-SLA", { noHp: "081300008888" })).body.toko as { kode: string }[]).map((t) => t.kode), ["C-DUR002"]);
    acc.pelanggan.push({ id: 91, customerNo: "C-MEL001-CBB", name: "MELATI JAYA {C-MEL001}", mobilePhone: "+6281300007777" });
    assert.deepEqual(((await cari("u-sla", "M-SLA", { noHp: "081300007777" })).body.toko as { kode: string }[]).map((t) => t.kode), ["C-MEL001"]);
    // Pengajuan Sales lain yang masih berjalan.
    const { f, id } = formNoo({ salesCode: "M-SLB", namaToko: "WARUNG CEMPAKA", alamat: "JL. TERATAI 3", nik: "7371111111110001", noHp: "081311110001", lat: "-3.5" });
    assert.equal((await ajukan("u-slb", f)).status, 201);
    const sama = await cari("u-sla", "M-SLA", { namaToko: "CEMPAKA", alamat: "TERATAI 3", lat: -3.5003 });
    assert.deepEqual((sama.body.ajuan as Record<string, unknown>[]).map((x) => [x.namaToko, x.divisi, x.status, x.milikSendiri]), [["WARUNG CEMPAKA", "CABANG A", "menunggu_spv", false]]);
    for (const rahasia of ["M-SLB", "SALES B", "PEMILIK A", "081311110001", "7371111111110001"]) assert.ok(!sama.teks.includes(rahasia), `tidak boleh terlihat: ${rahasia}`);
    assert.deepEqual(tolakHalus(await cari("u-sla", "M-SLB", {})), [403, "BUKAN_PEMILIK"]);
    assert.deepEqual(tolakHalus(await cari("u-sla", "M-SLA", { kota: "" })), [400, "ISIAN_WAJIB"]);
    // Mengirim pengajuan tanpa menjawab = ditolak server juga; sesudah menyatakan berbeda, alasannya terbaca SPV.
    const kirim = { namaToko: "MELATI JAYA", alamat: "JL. ANGGREK 7", nik: "7371111111110002", noHp: "081311110002" };
    assert.deepEqual(tolakHalus(await ajukan("u-sla", formNoo(kirim).f)), [409, "TOKO_SAMA"]);
    const beda = formNoo({ ...kirim, beda: "C-MEL001", alasanBeda: "Lapak kedua di gang belakang, pemiliknya lain." });
    assert.equal((await ajukan("u-sla", beda.f)).status, 201);
    const baca = await rinci("u-spva", beda.id);
    assert.deepEqual([(baca.body.row as Record<string, unknown>).alasanBeda, (baca.body.serupa as { toko: { kode: string }[] }).toko.map((t) => t.kode)], ["Lapak kedua di gang belakang, pemiliknya lain.", ["C-MEL001"]]);
    await pool.query(`UPDATE noo_toko SET status = 'ditolak', alasan_tolak = 'Selesai uji.', diputuskan_oleh = 'u-spva', diputuskan_pada = now() WHERE id = ANY($1)`, [[id, beda.id]]);
});

test("dua Sales mengirim toko yang sama bersamaan: satu diterima, satu diberi tahu tokonya sudah diajukan", { skip: pgSkip }, async () => {
    const isi = { namaToko: "RUMAH KOPI SENJA", alamat: "JL. SENJA 12", lat: "-3.2" };
    const [x, y] = await Promise.all([ajukan("u-sla", formNoo({ ...isi, nik: "7371121212120001", noHp: "081312120001" }).f),
        ajukan("u-slb", formNoo({ ...isi, salesCode: "M-SLB", nik: "7371121212120002", noHp: "081312120002" }).f)]);
    assert.deepEqual([x.status, y.status].sort(), [201, 409], `${x.teks} | ${y.teks}`);
    const kalah = x.status === 409 ? x : y;
    assert.deepEqual([kalah.body.kode, (kalah.body.sama as { ajuan: { namaToko: string }[] }).ajuan.map((a) => a.namaToko)], ["TOKO_SAMA", ["RUMAH KOPI SENJA"]]);
});

test("Admin mendaftarkan ke Accurate: kode urut yang belum pernah dipakai, masuk divisi pengaju dan jadwalnya; menekan dua kali tetap satu pelanggan; NIK tidak tercatat di mana pun", { skip: pgSkip }, async () => {
    const nik = "7371131313130001", id = await siapDaftar({ namaToko: "Sinar Kenari", nik, noHp: "081313130001" });
    // SIN001 ada di data kita, SIN002 hanya di penjualan lama, SIN003 sudah ada di Accurate tetapi belum masuk ke data kita.
    await pool.query(`INSERT INTO customer (id, "customerNo", name, branch_id, branch_name, suspended) VALUES (41, 'C-SIN001-CBB', 'SINAR LAMA', 202, 'CABANG B', true)`);
    await pool.query(`INSERT INTO riwayat_lama (cust_code, item_no, principle, faktur) VALUES ('C-SIN002-CBB', 'B1', 'P', '[]')`);
    acc.pelanggan.push({ id: 92, customerNo: "C-SIN003-CBB", name: "SINAR BARU MASUK {C-SIN003}", mobilePhone: "" });
    const lihat = await rinci("u-admin", id);
    assert.deepEqual(lihat.body.divisi, { nama: "CABANG A", akhiran: "CBA", TT: { limit: 300000, umur: 21 }, MT: { limit: 200000, umur: 14 } });
    for (const u of ["u-spva", "u-tax", "u-mgr", "u-sla"]) assert.equal((await aksi(u, id, ISI_ADMIN)).status, 403, `${u} tidak mendaftarkan`);
    for (const salah of [{ nama: " " }, { kota: "PARIS" }, { tipe: "NKA" }, { termin: "" }, { golongan: "HOREKA" }]) assert.deepEqual(tolakHalus(await aksi("u-admin", id, { ...ISI_ADMIN, ...salah })), [400, "ISIAN_TIDAK_SAH"]);
    assert.equal(acc.kiriman.length, 0, "belum ada yang terkirim");
    const [p, q] = await Promise.all([aksi("u-admin", id, ISI_ADMIN), aksi("u-admin", id, ISI_ADMIN)]);
    assert.ok([p, q].some((x) => x.status === 200), `${p.teks} | ${q.teks}`);
    assert.equal(diAccurate("C-SIN004").length, 1, "satu pelanggan walau ditekan dua kali");
    const ok = p.status === 200 ? p : q, c = diAccurate("C-SIN004")[0], k = acc.kiriman[0];
    assert.deepEqual([(ok.body.row as Record<string, unknown>).status, (ok.body.row as Record<string, unknown>).customerNo, ok.body.beda], ["terdaftar", "C-SIN004-CBA", []]);
    assert.deepEqual([c.name, k.branchName, k.categoryName, k.priceCategoryName, k.termName, k.customerLimitAmountValue, k.customerLimitAgeValue, k.billStreet, k.npwpNo, k.wpName, k.taxStreet, k.nitku, k.mobilePhone, k.charField1],
        ["SINAR KENARI {C-SIN004}", "CABANG A", "TT", "TT", "net 10", 300000, 21, "JL. KENARI 5", nik, "PEMILIK A", "JL. KTP 1", `${nik}000000`, "081313130001", "C-SIN004"]);
    // Salinan pelanggan langsung ada, jadi Sales langsung bisa order.
    assert.deepEqual(await satuBaris(`SELECT "customerNo" AS no, branch_id::int AS cabang, suspended FROM customer WHERE id = $1`, [c.id]), { no: "C-SIN004-CBA", cabang: 201, suspended: false });
    const j = await satuBaris(`SELECT sales_code, principle, visit_frequency, minggu_pattern, kategori, is_active FROM jks_master WHERE cust_code = 'C-SIN004'`);
    assert.deepEqual([j.sales_code, j.principle, j.visit_frequency, j.kategori, j.is_active, ["ganjil", "genap"].includes(String(j.minggu_pattern))], ["M-SLA", "PRINCIPLE A", 2, "OUTLET BARU", true, true], JSON.stringify(j));
    assert.equal((await satuBaris<{ status: string }>(`SELECT status FROM toko_koordinat WHERE cust_code = 'C-SIN004'`)).status, "fix");
    assert.deepEqual([await nAudit("daftarkan", id), (await pool.query(`SELECT count(*)::int n FROM jks_master WHERE cust_code = 'C-SIN004'`)).rows[0].n], [1, 1]);
    for (const t of ["kontrol_audit_log", "accurate_write_attempt"]) assert.equal((await satuBaris<{ n: number }>(`SELECT count(*)::int n FROM ${t} x WHERE x::text LIKE '%${nik}%' OR x::text LIKE '%081313130001%'`)).n, 0, `${t} tanpa NIK dan nomor HP`);
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, ISI_ADMIN)), [409, "BELUM_SIAP_DIDAFTARKAN"]);
});

test("Accurate bermasalah saat pendaftaran: ditolak, terputus sebelum masuk, dan terputus sesudah masuk tidak pernah menghasilkan pelanggan ganda", { skip: pgSkip }, async () => {
    const isi = { ...ISI_ADMIN, nama: "Bintang Laut", alamat: "Jl. Karang 1" }, id = await siapDaftar({ namaToko: "Bintang Laut", nik: "7371141414140001", noHp: "081314140001" });
    acc.ulah = "mati";
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, isi)), [503, "ACCURATE_TIDAK_TERBACA"]);
    assert.equal(diAccurate("C-BIN").length, 0);
    acc.ulah = "tolak";
    const t = await aksi("u-admin", id, isi);
    assert.deepEqual(tolakHalus(t), [502, "ACCURATE_BELUM_MENERIMA"]);
    assert.match(String(t.body.error), /Termin tidak ditemukan/);
    acc.ulah = "putus";
    await tua();
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, isi)), [502, "ACCURATE_BELUM_MENERIMA"]);
    acc.ulah = "normal";
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, isi)), [409, "MASIH_DIPROSES"], "tunggu 2 menit: Accurate mungkin masih memproses");
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, { aksi: "tolak_admin", alasan: "Tidak jadi didaftarkan." })), [409, "MASIH_DIPROSES"], "kiriman terakhir belum tentu gagal");
    await tua();
    const ok = await aksi("u-admin", id, isi);
    assert.equal(ok.status, 200, ok.teks);
    assert.deepEqual(diAccurate("C-BIN").map((c) => c.customerNo), ["C-BIN001-CBA"], "kode yang sudah dipesan dipakai lagi");
    // Tersimpan di Accurate tetapi jawabannya tidak sampai: dicari dulu, tidak dikirim ulang.
    const lain = await siapDaftar({ namaToko: "Bintang Timur", nik: "7371141414140002", noHp: "081314140002" }), n = acc.kiriman.length;
    acc.ulah = "masuk-putus";
    const s = await aksi("u-admin", lain, { ...isi, nama: "Bintang Timur" });
    acc.ulah = "normal";
    assert.deepEqual([s.status, (s.body.row as Record<string, unknown>).customerNo, acc.kiriman.length - n], [200, "C-BIN002-CBA", 1], s.teks);
    // Admin menolak sebelum apa pun dikirim.
    const batal = await siapDaftar({ namaToko: "Bintang Barat", nik: "7371141414140003", noHp: "081314140003" });
    assert.equal((await aksi("u-admin", batal, { aksi: "tolak_admin", alasan: "Tokonya sudah tutup." })).status, 200);
    process.env.DAFTAR_PELANGGAN = "mati";
    const saklar = await siapDaftar({ namaToko: "Bintang Selatan", nik: "7371141414140004", noHp: "081314140004" });
    assert.deepEqual(tolakHalus(await aksi("u-admin", saklar, isi)), [503, "PENDAFTARAN_DIMATIKAN"]);
    delete process.env.DAFTAR_PELANGGAN;
});

/** Accurate tiruan berhenti di `jalur` sampai dilepas; `sampai` = permintaannya sudah masuk. */
function tahanDi(jalur: string) {
    let lepas = () => {}, sudah = () => {};
    const buka = new Promise<void>((r) => { lepas = r; }), sampai = new Promise<void>((r) => { sudah = r; });
    let sekali = true;
    acc.sebelum = async (j) => { if (j === jalur && sekali) { sekali = false; sudah(); await buka; } };
    return { sampai, lepas: () => { acc.sebelum = null; lepas(); } };
}
const TOLAK_ADMIN = { aksi: "tolak_admin", alasan: "Toko ini batal didaftarkan." };

test("kode yang ternyata dipakai toko lain di Accurate tidak pernah diakui sebagai milik pengajuan ini", { skip: pgSkip }, async () => {
    const isi = { ...ISI_ADMIN, nama: "Zamrud Asli" }, id = await siapDaftar({ namaToko: "Zamrud Asli", nik: "7371151515150011", noHp: "081315150011" });
    acc.ulah = "putus";
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, isi)), [502, "ACCURATE_BELUM_MENERIMA"]);
    acc.ulah = "normal";
    acc.pelanggan.push({ id: 7001, customerNo: "C-ZAM001-CBA", name: "ZAITUN LAIN {C-ZAM001}", mobilePhone: "", npwpNo: "7371999999990009" });
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, isi)), [409, "MASIH_DIPROSES"], "kiriman kita belum tentu gagal: kode lain belum boleh dipakai");
    await tua();
    const ok = await aksi("u-admin", id, isi), baris = await satuBaris<{ customer_id: string; kode_outlet: string }>(`SELECT customer_id, kode_outlet FROM noo_toko WHERE id = $1`, [id]);
    assert.deepEqual([ok.status, (ok.body.row as Record<string, unknown>).customerNo, baris.kode_outlet], [200, "C-ZAM002-CBA", "C-ZAM002"], ok.teks);
    assert.equal(Number(baris.customer_id), diAccurate("C-ZAM002")[0].id);
    assert.deepEqual(diAccurate("C-ZAM").map((c) => c.customerNo), ["C-ZAM001-CBA", "C-ZAM002-CBA"]);
});

test("Admin menolak atau menghubungkan sesudah kiriman tidak pasti: Accurate ditanya dulu, dan toko yang ternyata sudah terdaftar tidak bisa ditolak", { skip: pgSkip }, async () => {
    const isi = { ...ISI_ADMIN, nama: "Yakut Permai" }, id = await siapDaftar({ namaToko: "Yakut Permai", nik: "7371161616160001", noHp: "081316160001" });
    acc.ulah = "tolak";
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, isi)), [502, "ACCURATE_BELUM_MENERIMA"]);
    acc.ulah = "mati";
    await tua();
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, TOLAK_ADMIN)), [503, "ACCURATE_TIDAK_TERBACA"]);
    acc.ulah = "normal";
    const t = await aksi("u-admin", id, TOLAK_ADMIN);
    assert.deepEqual([t.status, (t.body.row as Record<string, unknown>).status], [200, "ditolak"], t.teks);
    // Tersimpan di Accurate, tetapi jawabannya dan pencarian sesudahnya sama-sama gagal.
    const masuk = await siapDaftar({ namaToko: "Yakut Timur", nik: "7371161616160002", noHp: "081316160002" }), n = acc.kiriman.length;
    acc.ulah = "masuk-putus";
    acc.sebelum = (j) => { if (j === "customer/list.do" && acc.kiriman.length > n) acc.ulah = "mati"; };
    assert.deepEqual(tolakHalus(await aksi("u-admin", masuk, { ...isi, nama: "Yakut Timur" })), [502, "ACCURATE_BELUM_MENERIMA"]);
    acc.sebelum = null;
    acc.ulah = "normal";
    assert.deepEqual(tolakHalus(await aksi("u-admin", masuk, { aksi: "tautkan", customerId: 1 })), [409, "SUDAH_DIKIRIM"], "sudah punya pelanggan sendiri");
    assert.deepEqual(tolakHalus(await aksi("u-admin", masuk, TOLAK_ADMIN)), [409, "SUDAH_DIKIRIM"]);
    assert.equal((await aksi("u-admin", masuk, { ...isi, nama: "Yakut Timur" })).status, 200);
    assert.deepEqual([acc.kiriman.length - n, diAccurate("C-YAK").length], [1, 1], "satu kiriman, satu pelanggan");
});

test("toko yang sudah didaftarkan manual di Accurate sesudah diperiksa Tax: diminta dihubungkan, bukan didaftarkan lagi; pelanggan yang hilang tidak membuat pengajuan buntu", { skip: pgSkip }, async () => {
    const nik = "7371191919190001", isi = { ...ISI_ADMIN, nama: "Topaz Indah" }, id = await siapDaftar({ namaToko: "Topaz Indah", nik, noHp: "081319190001" }), n = acc.kiriman.length;
    acc.pelanggan.push({ id: 9001, customerNo: "C-TOP001-CBA", name: "TOPAZ INDAH {C-TOP001}", mobilePhone: "", npwpNo: nik });
    const r = await aksi("u-admin", id, isi);
    assert.deepEqual(tolakHalus(r), [409, "SUDAH_DI_ACCURATE"]);
    assert.match(String(r.body.error), /C-TOP001-CBA/);
    acc.pelanggan.at(-1)!.npwpNo = "";
    acc.pelanggan.at(-1)!.mobilePhone = "081319190001";
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, isi)), [409, "SUDAH_DI_ACCURATE"], "tanpa NIK pun dikenali dari nomor HP");
    assert.equal(acc.kiriman.length, n);
    // Nomor isian (dipakai lebih dari lima toko) tidak menahan: toko itu tidak pernah ditunjukkan ke Sales. Angka yang sama di isian lain juga bukan tanda.
    const isian = await siapDaftar({ namaToko: "Kristal Rahma", nik: "7371191919190009", noHp: "081319190009" });
    acc.pelanggan.push(...["Kristal Rahmat", "Dolomit", "Feldspar", "Gipsum", "Hematit", "Kalsit"].map((x, i) => ({ id: 9100 + i, customerNo: `C-ISI00${i}-CBA`, name: x.toUpperCase(), mobilePhone: "081319190009", npwpNo: "" })),
        { id: 9110, customerNo: "C-ISI010-CBA", name: "KRISTAL RAHMA 19190009", mobilePhone: "", npwpNo: "" });
    const lolos = await aksi("u-admin", isian, { ...isi, nama: "Kristal Rahma" });
    assert.equal(lolos.status, 200, lolos.teks);
    // Dua toko satu pemilik yang sudah dinyatakan Sales, namanya mirip: keduanya tetap bisa didaftarkan, juga bila yang diajukan belakangan didaftarkan lebih dulu.
    const satu = await siapDaftar({ namaToko: "Opal Raya 1", nik: "7371191919190002", noHp: "081319190002" }), kode = String((await satuBaris<{ kode: string }>(`SELECT kode FROM noo_toko WHERE id = $1`, [satu])).kode);
    const { f, id: dua } = formNoo({ namaToko: "Opal Raya 2", nik: "7371191919190002", noHp: "081319190003", pemilikSama: "ya", alasanDuplikat: "Toko kedua pemilik ini." });
    const a = await ajukan("u-sla", f);
    assert.equal(a.status, 201, a.teks);
    assert.deepEqual((await satuBaris<{ pemilik_sama: string[] }>(`SELECT pemilik_sama FROM noo_toko WHERE id = $1`, [dua])).pemilik_sama, [kode]);
    assert.deepEqual([(await setujui("u-spva", dua, { konfirmasiPemilikSama: true })).status, (await setujuiTax(dua)).status], [200, 200]);
    for (const [x, nama] of [[dua, "Opal Raya 2"], [satu, "Opal Raya 1"]]) { const h = await aksi("u-admin", x, { ...isi, nama }); assert.equal(h.status, 200, h.teks); }
    assert.equal(diAccurate("C-OPA").length, 2);
    // Tercatat terkirim, server mati sebelum statusnya tersimpan, lalu pelanggannya dihapus di Accurate.
    await pool.query(`UPDATE noo_toko SET status = 'disetujui', customer_id = NULL, customer_no = NULL, ditautkan_oleh = NULL, ditautkan_oleh_nama = NULL, ditautkan_pada = NULL WHERE id = $1`, [dua]);
    assert.deepEqual(tolakHalus(await aksi("u-admin", dua, TOLAK_ADMIN)), [409, "SUDAH_DIKIRIM"]);
    acc.pelanggan.splice(acc.pelanggan.indexOf(diAccurate("C-OPA001")[0]), 1);
    assert.equal((await aksi("u-admin", dua, TOLAK_ADMIN)).status, 200);
});

test("dua Admin bersamaan: menolak atau menghubungkan tidak pernah berselisih dengan pendaftaran yang sedang berjalan", { skip: pgSkip }, async () => {
    const isi = { ...ISI_ADMIN, nama: "Safir Jaya" }, id = await siapDaftar({ namaToko: "Safir Jaya", nik: "7371171717170011", noHp: "081317170011" });
    // Sedang dikirim: yang lain diminta menunggu.
    const kirim = tahanDi("customer/save.do"), jalan = aksi("u-admin", id, isi);
    await kirim.sampai;
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, TOLAK_ADMIN)), [409, "MASIH_DIPROSES"]);
    assert.deepEqual(tolakHalus(await aksi("u-admin", id, { aksi: "tautkan", customerId: 1 })), [409, "MASIH_DIPROSES"]);
    kirim.lepas();
    assert.equal((await jalan).status, 200);
    // Ditolak saat pendaftaran masih mencari kodenya: tidak jadi dikirim.
    const batal = await siapDaftar({ namaToko: "Safir Barat", nik: "7371171717170012", noHp: "081317170012" }), n = acc.kiriman.length, cari = tahanDi("customer/list.do"), terlambat = aksi("u-admin", batal, { ...isi, nama: "Safir Barat" });
    await cari.sampai;
    assert.equal((await aksi("u-admin", batal, TOLAK_ADMIN)).status, 200);
    cari.lepas();
    assert.deepEqual(tolakHalus(await terlambat), [409, "SUDAH_DIPUTUSKAN"]);
    assert.deepEqual([acc.kiriman.length - n, (await satuBaris<{ status: string }>(`SELECT status FROM noo_toko WHERE id = $1`, [batal])).status], [0, "ditolak"]);
});

test("pernyataan pemilik sama hanya berlaku untuk toko yang ditunjukkan ke Sales: Tax tidak bisa menggantinya dengan KTP toko lain", { skip: pgSkip }, async () => {
    acc.pelanggan.push({ id: 8001, customerNo: "C-ORG001-CBB", name: "ORANG LAIN {C-ORG001}", npwpNo: "7371999999990001" });
    const x = formNoo({ namaToko: "Intan Satu", nik: "7371181818180001", noHp: "081318180001" }), kx = String(((await ajukan("u-sla", x.f)).body.row as Record<string, unknown>).kode);
    const y = formNoo({ namaToko: "Mutiara Dua", nik: "7371181818180002", noHp: "081318180001", pemilikSama: "ya", alasanDuplikat: "Nomor HP sama, toko kedua pemilik ini.", beda: kx, alasanBeda: "Toko lain milik orang yang sama." });
    assert.equal((await ajukan("u-sla", y.f)).status, 201);
    assert.equal((await setujui("u-spva", y.id, { konfirmasiPemilikSama: true })).status, 200);
    assert.deepEqual(tolakHalus(await setujuiTax(y.id, { nik: "7371999999990001" })), [409, "KTP_DIPAKAI_TOKO_LAIN"]);
    const ok = await setujuiTax(y.id, { nik: "7371181818180001" });
    assert.equal(ok.status, 200, `KTP milik toko yang dinyatakan Sales boleh dipakai: ${ok.teks}`);
});

test("toko divisi lain: ketik kodenya, langsung dikunjungi, dan terdaftar di divisi Sales sesudah hasilnya Order; sekali saja, tanpa menyalin toko khusus", { skip: pgSkip }, async () => {
    const lihat = async (kode: string, u = "u-sla") => jawab(await sebagai(u, () => m.toko.GET(req(`/api/form-kontrol/luar-rute/toko?kode=${encodeURIComponent(kode)}`))));
    const tambah = async (customerNo: string) => jawab(await sebagai("u-sla", () => m.luar.POST(req("/api/form-kontrol/luar-rute", "POST", { salesCode: "M-SLA", principle: "PRINCIPLE A", date: HARI_INI, customerNo, divisiLain: true, alasan: "TOKO_MINTA" }))));
    const daftarkan = async (custCode: string, o: Record<string, unknown> = {}, u = "u-sla") => jawab(await sebagai(u, () => m.daftarkan.POST(req("/api/form-kontrol/luar-rute/daftar", "POST", { salesCode: "M-SLA", custCode, principle: "PRINCIPLE A", date: HARI_INI, ...o }))));
    await pool.query(`INSERT INTO customer (id, "customerNo", name, alamat, branch_id, branch_name, category_name, suspended) VALUES
        (51, 'C-RAM010-CBB', 'RAMAI SELALU {C-RAM010}', 'JL. MAWAR 2', 202, 'CABANG B', 'TT', false), (52, 'C-NKA011-CBB', 'SWALAYAN BESAR {C-NKA011}', NULL, 202, 'CABANG B', 'NKA', false),
        (53, 'C-TID012-CBB', 'TIDUR {C-TID012}', NULL, 202, 'CABANG B', 'TT', false), (54, 'C-TID012-CBA', 'TIDUR {C-TID012}', NULL, 201, 'CABANG A', 'TT', true)`);
    acc.pelanggan.push({ id: 51, customerNo: "C-RAM010-CBB", name: "RAMAI SELALU {C-RAM010}", category: { name: "TT" }, term: { name: "net 15" }, billStreet: "JL. MAWAR 2", billCity: "MAKASSAR", billProvince: "SULAWESI SELATAN",
        npwpNo: "7371151515150001", wpName: "PEMILIK RAMAI", taxStreet: "JL. KTP 9", mobilePhone: "081315150001", detailContact: [{ name: "PEMILIK RAMAI" }], charField3: "HOREKA_UTARA KOTA" });
    assert.deepEqual((await lihat("c-ram010")).body.toko, { kode: "C-RAM010", nama: "RAMAI SELALU", alamat: "JL. MAWAR 2", divisi: ["CABANG B"], disini: null, sebab: null });
    assert.deepEqual((await lihat("C-RAM010-CBB")).body.toko, (await lihat("C-RAM010")).body.toko, "kode dengan akhiran divisi lain juga dikenal");
    assert.deepEqual([tolakHalus(await lihat("C-XXX999")), tolakHalus(await lihat("RAMAI"))], [[404, "TOKO_TIDAK_DITEMUKAN"], [400, "KODE_TIDAK_SAH"]]);
    assert.match(String(((await lihat("C-NKA011")).body.toko as { sebab: string }).sebab), /aturan khusus/);
    assert.match(String(((await lihat("C-TID012")).body.toko as { sebab: string }).sebab), /tidak aktif/);
    // Ditahan di semua divisinya = tidak disalin. Ditahan di satu divisi saja = disalin dari divisi yang masih melayaninya, dengan termin aslinya.
    await pool.query(`INSERT INTO customer (id, "customerNo", name, branch_id, branch_name, category_name, suspended, credit_limit_enabled, credit_limit_amount, credit_age_limit_enabled, credit_age_limit_days) VALUES
        (55, 'C-TAH013-CBB', 'TERTAHAN {C-TAH013}', 202, 'CABANG B', 'TT', false, true, 1, true, 1), (56, 'C-SEB014-CBB', 'SEBAGIAN {C-SEB014}', 202, 'CABANG B', 'TT', false, true, 1, true, 1),
        (57, 'C-SEB014-CBC', 'SEBAGIAN {C-SEB014}', 203, 'CABANG C', 'TT', false, true, 500000, true, 14)`);
    acc.pelanggan.push({ id: 56, customerNo: "C-SEB014-CBB", name: "SEBAGIAN {C-SEB014}", category: { name: "TT" }, term: { name: "net 30" } }, { id: 57, customerNo: "C-SEB014-CBC", name: "SEBAGIAN {C-SEB014}", category: { name: "TT" }, term: { name: "C.B.D" }, billStreet: "JL. MELATI 3" });
    assert.match(String(((await lihat("C-TAH013")).body.toko as { sebab: string }).sebab), /ditahan di semua divisinya/);
    assert.deepEqual([tolakHalus(await tambah("C-TAH013")), (await tambah("C-SEB014")).status], [[409, "TOKO_KHUSUS"], 201]);
    await pool.query(`INSERT INTO ao_control_daily (id, date, period_month, period_year, sales_code, cust_code, principle, status, checkin_at, created_at, updated_at) SELECT 'ao-' || k, $1, 12, 2026, 'M-SLA', k, 'PRINCIPLE A', 'ordered', now(), now(), now() FROM unnest(ARRAY['C-TAH013', 'C-SEB014']) k`, [HARI_INI]);
    assert.deepEqual([tolakHalus(await daftarkan("C-TAH013")), (await daftarkan("C-SEB014")).status], [[409, "TOKO_KHUSUS"], 201]);
    assert.deepEqual([acc.kiriman.at(-1)!.customerNo, acc.kiriman.at(-1)!.termName, acc.kiriman.at(-1)!.billStreet], ["C-SEB014-CBA", "C.B.D", "JL. MELATI 3"], "bayar di muka tetap bayar di muka");
    assert.deepEqual([tolakHalus(await tambah("C-NKA011")), tolakHalus(await tambah("C-100001"))], [[409, "TOKO_KHUSUS"], [409, "SUDAH_DI_DIVISI"]]);
    const t = await tambah("C-RAM010");
    assert.equal(t.status, 201, t.teks);
    // Belum dikunjungi, atau hasilnya bukan Order = belum didaftarkan.
    assert.deepEqual(tolakHalus(await daftarkan("C-RAM010")), [409, "BELUM_ORDER"]);
    await pool.query(`INSERT INTO ao_control_daily (id, date, period_month, period_year, sales_code, cust_code, principle, status, checkin_at, created_at, updated_at) VALUES ('ao-ram', $1, 12, 2026, 'M-SLA', 'C-RAM010', 'PRINCIPLE A', 'not_order', now(), now(), now())`, [HARI_INI]);
    assert.deepEqual(tolakHalus(await daftarkan("C-RAM010")), [409, "BELUM_ORDER"]);
    await pool.query(`UPDATE ao_control_daily SET status = 'ordered' WHERE id = 'ao-ram'`);
    assert.deepEqual(tolakHalus(await daftarkan("C-RAM010", {}, "u-slb")), [403, "BUKAN_PEMILIK"]);
    assert.deepEqual(tolakHalus(await daftarkan("C-RAM010", { date: "2026-01-05" })), [400, "TANGGAL_BUKAN_HARI_INI"]);
    const n = acc.kiriman.length, [x, y] = await Promise.all([daftarkan("C-RAM010"), daftarkan("C-RAM010")]);
    assert.ok([x, y].some((r) => r.status === 201 && r.body.customerNo === "C-RAM010-CBA"), `${x.teks} | ${y.teks}`);
    assert.deepEqual([diAccurate("C-RAM010-CBA").length, acc.kiriman.length - n], [1, 1], "satu pelanggan walau dikirim dua kali");
    const k = acc.kiriman.at(-1)!;
    assert.deepEqual([k.name, k.branchName, k.termName, k.npwpNo, k.wpName, k.taxStreet, k.billStreet, k.customerLimitAmountValue, k.customerLimitAgeValue, k.charField3],
        ["RAMAI SELALU {C-RAM010}", "CABANG A", "net 15", "7371151515150001", "PEMILIK RAMAI", "JL. KTP 9", "JL. MAWAR 2", 300000, 21, "HOREKA_UTARA KOTA"]);
    const ulang = await daftarkan("C-RAM010");
    assert.deepEqual([ulang.status, ulang.body.customerNo, ulang.body.baru, acc.kiriman.length - n], [200, "C-RAM010-CBA", false, 1]);
    const c = diAccurate("C-RAM010-CBA")[0];
    assert.equal(Number((await satuBaris<{ id: string }>(`SELECT customer_id AS id FROM kunjungan_luar_rute WHERE cust_code = 'C-RAM010'`)).id), c.id, "kunjungannya terhubung ke pelanggan barunya");
    assert.equal((await satuBaris<{ n: number }>(`SELECT count(*)::int n FROM kontrol_audit_log x WHERE action = 'daftarkan_divisi' AND x::text LIKE '%7371151515150001%'`)).n, 0, "catatan tanpa NIK");
});

// =========================================================================== DDL / migrasi / RBAC

type Cek = { cek: string; ok: boolean | null };
const barisTerakhir = (hasil: unknown) => { const h = (Array.isArray(hasil) ? hasil : [hasil]) as { rows: Cek[] }[]; return h[h.length - 1].rows; };
async function skemaBaru(dasar: boolean) {
    const s = `uji_nood_${randomUUID().slice(0, 8)}`;
    await admin.query(`CREATE SCHEMA ${s}`);
    skemaLain.push(s);
    if (dasar) for (const t of ["kunjungan_luar_rute", "jks_master", "customer", "branch", "accurate_employee", "sales_profile", "kontrol_audit_log", "user"]) {
        await admin.query(`CREATE TABLE ${s}."${t}" (LIKE ${skema}."${t}" INCLUDING DEFAULTS)`);
    }
    return { skema: s, pool: new Pool({ connectionString: urlSkema(s), max: 2 }) };
}
async function katalog(p: Pool) {
    const kol = (await p.query(`SELECT a.attname AS c, format_type(a.atttypid, a.atttypmod) AS tipe, a.attnotnull AS wajib,
            pg_get_expr(d.adbin, d.adrelid) AS bawaan FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = to_regclass('noo_toko') AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`)).rows;
    const cek = (await p.query(`SELECT conname, pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid = to_regclass('noo_toko') ORDER BY 1`)).rows;
    const idx = (await p.query(`SELECT indexname, regexp_replace(indexdef, ' ON [^ ]+ ', ' ON ') d FROM pg_indexes WHERE schemaname = current_schema()
        AND tablename = 'noo_toko' ORDER BY 1`)).rows;
    return { kol, cek, idx };
}

test("PG NOO: DDL_NOO dua kali idempoten + VERIFIKASI (+ sabotase hak/CHECK/indeks); migrate-pg OK->SKIP; = 0035 = Drizzle", { skip: pgSkip }, async () => {
    const PERAN_UJI = `uji_app_${randomUUID().slice(0, 8)}`;
    const ddl = (await berkas("../../docs/handover/DDL_NOO.sql")).replaceAll("accapi_app", PERAN_UJI);
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] };
    const entri = migrations.find((x) => x.nama === "noo_toko (NOO)");
    assert.ok(entri, "entri migrate-pg");
    const migrasi = async (p: Pool, e = entri) => ((await p.query(e.sudahAda)).rowCount ? "SKIP" : (await p.query(e.sql), "OK"));
    const alur = migrations.find((x) => x.nama === "alur toko baru")!;

    const a = await skemaBaru(false);
    assert.equal(await migrasi(a.pool), "OK");
    assert.equal(await migrasi(a.pool), "SKIP", "sesudah tabel ada entri dilewati");
    const b = await skemaBaru(true);
    for (let i = 0; i < 2; i++) {
        const v = barisTerakhir(await b.pool.query(ddl));
        assert.equal(v.length, 11, "VERIFIKASI lengkap");
        for (const x of v) assert.notEqual(x.ok, false, `VERIFIKASI gagal: ${x.cek}`);
    }
    assert.equal(await migrasi(b.pool), "SKIP", "DDL manual sebelum image -> migrate-pg SKIP");
    const c = await skemaBaru(false);
    await c.pool.query(await berkas("../../db/migrations/0035_noo_toko.sql"));
    // 0098 (tahap Tax, kode outlet) menyusul di atas ketiganya; jalan kedua dilewati.
    for (const x of [a, b]) assert.deepEqual([await migrasi(x.pool, alur), await migrasi(x.pool, alur)], ["OK", "SKIP"]);
    for (let i = 0; i < 2; i++) await c.pool.query(await berkas("../../db/migrations/0098_alur_noo.sql"));
    const [ka, kb, kc] = [await katalog(a.pool), await katalog(b.pool), await katalog(c.pool)];
    assert.equal(ka.kol.length, 47);
    assert.equal(ka.cek.length, 8, "PK + 7 CHECK");
    assert.equal(ka.idx.length, 8, "PK + 7 indeks");
    assert.deepEqual(kb, ka, "DDL = migrate-pg");
    assert.deepEqual(kc, ka, "0035 = migrate-pg");
    const cfg = getTableConfig(nooToko);
    assert.deepEqual(cfg.columns.map((x) => ({ c: x.name, tipe: x.getSQLType().replace("timestamp with time zone", "timestamptz"), wajib: x.notNull, bawaan: x.hasDefault })),
        ka.kol.map((x) => ({ c: x.c, tipe: String(x.tipe).replace("timestamp with time zone", "timestamptz"), wajib: x.wajib, bawaan: x.bawaan !== null })));
    assert.deepEqual(cfg.checks.map((x) => x.name).sort(), ka.cek.map((x) => x.conname).filter((n) => !n.endsWith("_pkey")).sort());
    assert.deepEqual(cfg.indexes.map((x) => x.config.name).sort(), ka.idx.map((x) => x.indexname).filter((n) => !n.endsWith("_pkey")).sort());
    for (const n of ["idx_noo_customer", "idx_noo_nik", "idx_noo_hp", "idx_noo_kode_outlet"]) assert.ok(cfg.indexes.find((x) => x.config.name === n)?.config.where, `${n} parsial juga di Drizzle`);

    // Sebagian: tabel ada tanpa indeks unik pelanggan -> sudahAda false -> entri melengkapi.
    const d = await skemaBaru(false);
    await d.pool.query(entri.sql);
    await d.pool.query("DROP INDEX idx_noo_customer");
    assert.equal(await migrasi(d.pool), "OK");
    assert.equal(await migrasi(d.pool, alur), "OK");
    assert.deepEqual(await katalog(d.pool), ka);

    const verif = ddl.slice(ddl.lastIndexOf("COMMIT;") + "COMMIT;".length);
    const e = await skemaBaru(true); // tanpa 0098: berkas serah terima ini mendahuluinya
    await e.pool.query(ddl);
    const k = await e.pool.connect();
    try {
        await k.query("BEGIN");
        await k.query(`CREATE ROLE ${PERAN_UJI} NOLOGIN`);
        await k.query(`GRANT USAGE ON SCHEMA ${e.skema} TO ${PERAN_UJI}`);
        await k.query(`GRANT SELECT, INSERT ON kunjungan_luar_rute TO ${PERAN_UJI}`);
        await k.query(`GRANT SELECT ON customer, branch, accurate_employee, sales_profile, jks_master TO ${PERAN_UJI}`);
        await k.query(`GRANT INSERT ON kontrol_audit_log TO ${PERAN_UJI}`);
        await k.query(`GRANT DELETE, TRUNCATE ON noo_toko TO ${PERAN_UJI}`); // default privileges L1g -> blok 2 mencabut
        await k.query(ddl.slice(ddl.indexOf("DO $$"), ddl.indexOf("END $$;") + "END $$;".length));
        for (const v of (await k.query(verif)).rows as Cek[]) assert.equal(v.ok, true, `hak penuh: ${v.cek}`);
        await k.query(`GRANT DELETE ON noo_toko TO ${PERAN_UJI}`);
        await k.query(`REVOKE INSERT ON kontrol_audit_log FROM ${PERAN_UJI}`);
        await k.query("ALTER TABLE noo_toko DROP CONSTRAINT noo_toko_duplikat");
        await k.query("ALTER TABLE noo_toko ADD CONSTRAINT noo_toko_duplikat CHECK (true)");
        await k.query("DROP INDEX idx_noo_nik");
        const kurang = (await k.query(verif)).rows as Cek[];
        const nilai = (awal: string) => kurang.find((v) => v.cek.startsWith(awal))?.ok;
        assert.equal(nilai(`${PERAN_UJI} tanpa DELETE`), false, "sabotase DELETE terbaca");
        assert.equal(nilai(`prasyarat: ${PERAN_UJI} boleh INSERT kontrol_audit_log`), false);
        assert.equal(nilai("CHECK status"), false, "CHECK dilemahkan terbaca");
        assert.equal(nilai("indeks idx_noo_sales"), false, "indeks hilang terbaca");
        assert.equal(kurang.filter((v) => v.ok === false).length, 4, "hanya yang disabotase");
    } finally {
        await k.query("ROLLBACK");
        k.release();
    }
    for (const x of [a, b, c, d, e]) await x.pool.end();
});

test("RBAC_PRESET_NOO: SPV/SM noo_setujui, Admin + noo_ktp + noo_tautkan; Admin Sales/Manager tidak; idempoten (jalan kedua 0/0); audit per grup", { skip: pgSkip }, async () => {
    const sql = await berkas("../../docs/handover/RBAC_PRESET_NOO.sql");
    const k = await pool.connect();
    try {
        await k.query("BEGIN");
        await k.query(`DELETE FROM group_permission WHERE permission_key LIKE 'form_kontrol.noo_%' OR group_id = 'g-tax'`);
        const hasil = (r: unknown) => { const a = (Array.isArray(r) ? r : [r]) as { rows: Record<string, string>[] }[]; return a.find((x) => x.rows?.[0]?.izin_disisipkan !== undefined)!.rows[0]; };
        const satu = hasil(await k.query(sql.replace(/^BEGIN;$/m, "").replace(/^COMMIT;$/m, "")));
        assert.deepEqual([Number(satu.izin_disisipkan), Number(satu.audit)], [7, 4]);
        const dua = hasil(await k.query(sql.replace(/^BEGIN;$/m, "").replace(/^COMMIT;$/m, "")));
        assert.deepEqual([Number(dua.izin_disisipkan), Number(dua.audit)], [0, 0]);
        const kunci = (await k.query(`SELECT g.name, array_agg(p.permission_key ORDER BY p.permission_key) k FROM group_permission p JOIN access_group g ON g.id = p.group_id
            WHERE p.permission_key LIKE 'form_kontrol.noo_%' GROUP BY g.name ORDER BY g.name`)).rows;
        assert.deepEqual(kunci, [{ name: "Admin", k: ["form_kontrol.noo_ktp", "form_kontrol.noo_setujui", "form_kontrol.noo_tautkan"] }, { name: "SM", k: ["form_kontrol.noo_setujui"] },
            { name: "SPV", k: ["form_kontrol.noo_setujui"] }, { name: "Tax", k: ["form_kontrol.noo_pajak"] }]);
    } finally {
        await k.query("ROLLBACK");
        k.release();
    }
});
