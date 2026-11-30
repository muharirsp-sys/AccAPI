/* Limit pelanggan (owner 17 Nov 2026, aturan pemulih 30 Nov 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): SKEMA SEKALI-PAKAI (customer
 * disalin `LIKE public.customer` + db/migrations/0045; search_path hanya skema itu; DROP di akhir). Membuktikan jalur yang tidak terjangkau uji
 * murni: webhook upsertMasterById -> upsertPage customer -> pengamat (limit_menit_simpan + limit_hendra_ubah), pemulih lewat adapter
 * Postgres (klaim/selesai/hitungMenit) dengan Accurate tiruan, impor dipertahankan, edit satuan tanpa Hendra yang melonggarkan dikembalikan,
 * simpanan pemulih sendiri dan simpanan Konsol = `sistem`, migrate-pg SKIP.
 * Tanpa env dilewati. Data contoh generik. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_hendra_${randomUUID().slice(0, 8)}`;
let admin: Pool;
let pool: Pool;
const urlSkema = () => { const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`); return u.toString(); };
const berkas = (p: string) => readFile(new URL(p, import.meta.url), "utf8");
let sync: typeof import("./sync.ts");
let hendra: typeof import("./pelanggan-hendra.ts");

const CREDS = { sessionHost: "https://accurate.uji", sessionId: "s", apiKey: "k", databaseId: "1" };
const TARGET = { sessionHost: CREDS.sessionHost, sessionId: "s", accessToken: "k" };
type Baris = Record<string, unknown>;
let detail: Record<number, Baris> = {};
const kiriman: { path: string; body: unknown }[] = [];
const fetchAsli = globalThis.fetch;

const pelanggan = (id: number, lastUpdate: string, nilai: number, notes = "", hari = 28) => ({
    id, customerNo: id === 22001 ? "C-PEL017-FR" : `C-UJI${id}`, name: `TOKO ${id}`, notes, lastUpdate,
    customerLimitAmount: true, customerLimitAmountValue: nilai, customerLimitAge: true, customerLimitAgeValue: hari,
});

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of ["customer", "sync_state"]) {
        await admin.query(`CREATE TABLE ${skema}.${t} (LIKE public.${t} INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    }
    pool = new Pool({ connectionString: urlSkema(), max: 2 });
    await pool.query(await berkas("../db/migrations/0045_limit_hendra.sql"));
    await pool.query(await berkas("../db/migrations/0045_limit_hendra.sql")); // jalan ulang = tanpa perubahan
    // Keadaan 10 Nov: C-PEL017-FR limit 445rb (Hendra) + 25 pelanggan lain.
    for (const p of [pelanggan(22001, "10/11/2026 09:00:00", 445000, "Hendra"), ...Array.from({ length: 25 }, (_, i) => pelanggan(i + 1, "10/11/2026 09:00:00", 1000))]) {
        await pool.query(`INSERT INTO customer (id, "customerNo", name, credit_limit_enabled, credit_limit_amount, credit_age_limit_enabled, credit_age_limit_days,
            raw_data, last_update) VALUES ($1, $2, $3, true, $4, true, 28, to_jsonb($5::text), $6)`, [p.id, p.customerNo, p.name, p.customerLimitAmountValue, JSON.stringify(p), p.lastUpdate]);
    }
    process.env.DATABASE_URL = urlSkema();
    sync = await import("./sync.ts");
    hendra = await import("./pelanggan-hendra.ts");
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
        const u = new URL(String(url));
        kiriman.push({ path: u.pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (u.pathname.endsWith("/customer/detail.do")) return new Response(JSON.stringify({ s: true, d: detail[Number(u.searchParams.get("id"))] }), { status: 200 });
        if (u.pathname.endsWith("/customer/save.do")) return new Response(JSON.stringify({ s: true, d: ["berhasil disimpan"] }), { status: 200 });
        if (u.pathname.endsWith("/customer/list.do")) return new Response(JSON.stringify({ s: true, d: [], sp: { rowCount: 1 } }), { status: 200 });
        return new Response("{}", { status: 404 });
    }) as typeof fetch;
});

after(async () => {
    if (!PG_URL) return;
    globalThis.fetch = fetchAsli;
    await (await import("./db.ts")).pool.end().catch(() => undefined);
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});

const ubah = async () => (await pool.query(`SELECT customer_id, last_update, lama, baru, status FROM limit_hendra_ubah ORDER BY id`)).rows;
const menit = async (m: string) => Number((await pool.query(`SELECT jumlah FROM limit_menit_simpan WHERE menit = $1`, [m])).rows[0]?.jumlah ?? 0);
/** Waktu berlalu: peristiwa dianggap teramati 1 jam lalu (pemulih menunggu 15 menit sejak teramati). */
const lewatSejam = () => pool.query(`UPDATE limit_hendra_ubah SET dicatat_pada = now() - interval '1 hour'`);
const tulisSave = () => kiriman.filter((k) => k.path.endsWith("/customer/save.do"));

test("PG limit (owner 30 Nov): impor dipertahankan; edit satuan tanpa Hendra yang melonggarkan dikembalikan; Hendra & Konsol dibiarkan", { skip: pgSkip }, async () => {
    // 1) Impor 13 Nov 10:22: semua pelanggan disimpan ulang; C-PEL017-FR (Hendra) 445rb -> 200rb, 25 lainnya 1.000 -> 200rb.
    detail = { 22001: pelanggan(22001, "13/11/2026 10:22:36", 200000, "Hendra") };
    for (let i = 1; i <= 25; i++) detail[i] = pelanggan(i, `13/11/2026 10:22:${String(10 + i).padStart(2, "0")}`, 200000);
    for (const id of [22001, ...Array.from({ length: 25 }, (_, i) => i + 1)]) await sync.upsertMasterById("customer", id, CREDS);
    assert.equal(await menit("13/11/2026 10:22"), 26);
    for (const id of [22001, 3]) await sync.upsertMasterById("customer", id, CREDS); // webhook ulang = tidak dihitung dua kali
    assert.equal(await menit("13/11/2026 10:22"), 26);
    const awal = await ubah();
    assert.equal(awal.length, 26, "semua pelanggan diamati, bukan hanya Hendra");
    assert.deepEqual(awal.filter((r) => Number(r.customer_id) === 22001).map((r) => [r.status, r.lama.nilai, r.baru.nilai]), [["baru", 445000, 200000]]);

    // 2a) Baru teramati (< 15 menit): belum diputuskan, tidak ada tulis.
    kiriman.length = 0;
    const tunda = await hendra.jalankanPulihLimitHendra(TARGET);
    assert.ok("ditunda" in tunda && tunda.ditunda === 26, JSON.stringify(tunda));
    // 2b) Sync pelanggan sedang berjalan: pemulih menunggu (hitungan bisa belum lengkap).
    await lewatSejam();
    await pool.query(`INSERT INTO sync_state (module, status, updated_at) VALUES ('customer', 'syncing', now() AT TIME ZONE 'UTC')`);
    assert.ok("tertunda" in (await hendra.jalankanPulihLimitHendra(TARGET)));
    await pool.query(`UPDATE sync_state SET status = 'idle' WHERE module = 'customer'`);
    // 2c) Menit ramai = impor massal: DIPERTAHANKAN (juga pelanggan Hendra), tanpa baca/tulis Accurate.
    const h = await hendra.jalankanPulihLimitHendra(TARGET);
    assert.ok("dibiarkan" in h && h.dibiarkan.length === 26 && h.dipulihkan.length === 0, JSON.stringify(h));
    assert.equal(kiriman.length, 0);
    assert.deepEqual([...new Set((await ubah()).map((r) => r.status))], ["dibiarkan"]);

    // 3) Edit satuan TANPA Hendra menaikkan limit pelanggan 3 ke 900rb -> dikembalikan ke 200rb (id + 4 kolom limit).
    detail[3] = pelanggan(3, "16/11/2026 08:00:10", 900000);
    await sync.upsertMasterById("customer", 3, CREDS);
    await lewatSejam();
    kiriman.length = 0;
    const h3 = await hendra.jalankanPulihLimitHendra(TARGET);
    if ("dipulihkan" in h3) assert.deepEqual(h3.dipulihkan, ["C-UJI3 (16/11/2026 08:00:10)"]);
    assert.deepEqual(tulisSave().map((k) => k.body), [{ id: 3, customerLimitAmount: true, customerLimitAmountValue: 200000, customerLimitAge: true, customerLimitAgeValue: 28 }]);
    assert.equal((await ubah()).at(-1)!.status, "dipulihkan");

    // 4) Webhook atas simpanan pemulih sendiri: `sistem`, menit itu tidak dihitung, jalan berikut tidak menulis apa pun.
    detail[3] = pelanggan(3, "17/11/2026 13:30:00", 200000);
    await sync.upsertMasterById("customer", 3, CREDS);
    assert.equal((await ubah()).at(-1)!.status, "sistem");
    assert.equal(await menit("17/11/2026 13:30"), 0);

    // 5) Edit satuan pelanggan Hendra menaikkan ke 900rb: dibiarkan (catatan dibaca dari Accurate), tidak ditulis.
    detail[22001] = pelanggan(22001, "16/11/2026 08:05:10", 900000, "Hendra");
    await sync.upsertMasterById("customer", 22001, CREDS);

    // 6) Simpanan lewat Konsol (penanda proxy) melonggarkan pelanggan 4 dan 5: `sistem`, tidak dikembalikan — penanda lebih dulu
    //    (pelanggan 4) maupun webhook lebih dulu (pelanggan 5).
    detail[4] = pelanggan(4, "16/11/2026 09:00:00", 5000000);
    await hendra.tandaiSimpananKonsol(TARGET, "/api/customer/save.do", { id: 4, customerLimitAmountValue: 5000000 }, new Date("2026-11-16T02:00:30Z"));
    await sync.upsertMasterById("customer", 4, CREDS);
    detail[5] = pelanggan(5, "16/11/2026 09:00:20", 5000000);
    await sync.upsertMasterById("customer", 5, CREDS);
    await hendra.tandaiSimpananKonsol(TARGET, "/api/customer/save.do", { customerNo: "C-UJI5", customerLimitAmountValue: 5000000 }, new Date("2026-11-16T02:00:40Z"));
    const konsol = (await ubah()).filter((r) => String(r.last_update).startsWith("16/11/2026 09:00"));
    assert.deepEqual(konsol.map((r) => [Number(r.customer_id), r.status]), [[4, "sistem"], [5, "sistem"]]);
    // 6b) Penanda TIDAK menandai edit tangan: simpanan terakhir Accurate sudah > 3 menit lalu (Konsol tak tercatat), atau path
    //     pos/customer (entitas lain). Pelanggan 6 tetap `baru` lalu dikembalikan.
    detail[6] = pelanggan(6, "16/11/2026 09:10:00", 900000);
    await sync.upsertMasterById("customer", 6, CREDS);
    await hendra.tandaiSimpananKonsol(TARGET, "/api/customer/save.do", { id: 6, name: "X" }, new Date("2026-11-16T02:20:00Z"));
    await hendra.tandaiSimpananKonsol(TARGET, "/api/pos/customer/save.do", { id: 6, name: "X" }, new Date("2026-11-16T02:10:10Z"));
    assert.equal((await ubah()).find((r) => r.last_update === "16/11/2026 09:10:00")!.status, "baru");

    kiriman.length = 0;
    await lewatSejam();
    const h5 = await hendra.jalankanPulihLimitHendra(TARGET);
    if ("dibiarkan" in h5) {
        assert.deepEqual(h5.dibiarkan, ["C-PEL017-FR (16/11/2026 08:05:10)"]);
        assert.deepEqual(h5.dipulihkan, ["C-UJI6 (16/11/2026 09:10:00)"]);
    }
    assert.deepEqual(tulisSave().map((k) => (k.body as { id: number }).id), [6], "hanya pelanggan 6; Hendra dan Konsol tidak ditulis");
    assert.equal((await ubah()).find((r) => r.last_update === "16/11/2026 08:05:10")!.status, "dibiarkan");
});

test("PG Hendra: entri migrate-pg 'limit hendra' = SKIP sesudah 0045", { skip: pgSkip }, async () => {
    const { migrations } = await import("../scripts/migrate-pg.mjs") as { migrations: { nama: string; sudahAda: string }[] };
    const m = migrations.find((x) => x.nama === "limit hendra");
    assert.ok(m, "entri migrate-pg ada");
    assert.equal((await pool.query(m!.sudahAda)).rowCount, 1);
});
