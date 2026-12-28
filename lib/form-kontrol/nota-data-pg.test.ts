/* Nota dari data kita (owner 22 Des 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): SKEMA SEKALI-PAKAI (tabel disalin
 * `LIKE public.*`, search_path hanya skema itu, DROP di akhir). Accurate dipalsukan lewat globalThis.fetch. Lewat titik masuk ASLI: route
 * webhook-backfill ?hantu=sisa dan bacaNotaToko. Dibuktikan: sapuan menyamakan sisa (berubah, dianggap lunas, belum ada, hantu) lewat detail.do
 * dan mencatat jamnya hanya bila tuntas; ?check=1 tidak mengubah apa pun; nota dibaca dari data tanpa menyentuh Accurate selama sapuan berlaku;
 * basi / belum pernah / Accurate diam > 3 jam / diminta langsung = Accurate; webhook yang gagal menyegarkan dicoba lagi oleh penambal menitan;
 * Accurate mati = cache bertanda "sinkron"; menyimpan pembayaran (route ao-control asli, sesi
 * dipalsukan) memeriksa Accurate langsung walau data kita masih sisa lama. Data contoh generik. Tanpa env dilewati. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Pool } from "pg";
import { pasangKunjungan } from "./uji-skema.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["sales_invoice", "invoice_outbox", "sales_profile", "sync_state", "customer", "branch", "accurate_oauth_session", "sales_invoice_line_change",
    "user", "access_group", "user_group", "group_permission", "jks_master", "ao_control_daily", "accurate_employee", "kunjungan_luar_rute", "noo_toko"];
const skema = `uji_nd_${randomUUID().slice(0, 8)}`;
const DB_FAKTUR = "db-uji-nd", RAHASIA = "rahasia-uji-nd", HARI = "2026-12-23";
let admin: Pool;
let pool: Pool;
let dbMod: typeof import("../db.ts");
let nota: typeof import("./nota-db.ts");
let route: typeof import("../../app/api/cron/webhook-backfill/route.ts");
let hook: typeof import("../../app/api/webhook/accurate/route.ts");
(globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage; // sebelum modul Next mana pun dimuat
const fetchAsli = globalThis.fetch;

/** Accurate palsu: id -> sisa; faktur tak terdaftar = sudah dihapus. `gagal` = detail.do id itu selalu HTTP 500; `sekali` = 500 hanya pada
 * permintaan pertama; `mati` = semua putus. */
let accurate: Map<number, number>;
let gagal: Set<number>;
let sekali: Set<number>;
let mati: boolean;
let panggilan: string[];
const faktur = (id: number, sisa: number) => ({ id, number: `INV/2612/ND${id}`, transDate: "01/12/2026", dueDate: "15/12/2026", totalAmount: 1_000_000,
    primeOwing: sisa, statusName: sisa > 0 ? "Belum Lunas" : "Lunas", customer: { id: 11, customerNo: "C-ND1-CS", name: "TOKO UJI" } });
const json = (isi: unknown, status = 200) => new Response(JSON.stringify(isi), { status, headers: { "content-type": "application/json" } });
const palsu = (async (alamat: string | URL) => {
    const u = new URL(String(alamat));
    // Pencocokan jumlah dokumen sesudah sapuan (lib/cocok-accurate-pg.test.ts yang mengujinya): di sini selalu sama dengan salinan. Semua faktur uji bertanggal 1 Desember.
    if (u.pathname.endsWith("/list.do") && !u.searchParams.has("outstandingFilter")) {
        const [dari, tabel] = [u.searchParams.get("filter.transDate.val[0]"), { "sales-invoice": "sales_invoice", "sales-return": "sales_return", customer: "customer", item: "item" }[u.pathname.split("/").at(-2)!]];
        return json({ s: true, d: [], sp: { page: 1, pageCount: 1, rowCount: dari && dari !== "01/12/2026" ? 0 : (await pool.query(`SELECT count(*)::int AS n FROM ${tabel}`)).rows[0].n } });
    }
    panggilan.push(u.pathname.split("/").pop()!);
    if (mati) throw new TypeError("fetch failed");
    if (u.pathname.endsWith("/list.do")) {
        assert.equal(u.searchParams.get("outstandingFilter"), "true");
        const d = [...accurate].filter(([, s]) => s > 0).sort(([a], [b]) => a - b).map(([id, s]) => faktur(id, s));
        return json({ s: true, d, sp: { page: 1, pageCount: 1, rowCount: d.length } });
    }
    const id = Number(u.searchParams.get("id"));
    if (gagal.has(id) || sekali.delete(id)) return json({}, 500);
    if (!accurate.has(id)) return json({ s: false, d: ["Faktur Penjualan tidak tepat."] });
    return json({ s: true, d: { ...faktur(id, accurate.get(id)!), detailItem: [{ id: id * 10, item: { no: "B1", name: "BARANG" }, quantity: 1, unitRatio: 1 }] } });
}) as typeof fetch;

const sapu = async (q = "") => (await route.GET(new Request(`http://uji.local/api/cron/webhook-backfill?hantu=sisa&jeda=0${q}`,
    { headers: { authorization: `Bearer ${RAHASIA}` } }))).json() as Promise<Record<string, unknown>>;
const cache = async () => Object.fromEntries((await pool.query("SELECT id, outstanding::float AS sisa FROM sales_invoice ORDER BY id")).rows.map((r) => [r.id, r.sisa]));
const jam = async () => (await pool.query("SELECT last_sync_timestamp AS t FROM sync_state WHERE module = 'sisa_tagihan'")).rows[0]?.t ?? null;
const setJam = (jamLalu: number) => pool.query(`INSERT INTO sync_state (module, last_sync_timestamp, status, updated_at) VALUES ('sisa_tagihan', $1::text, 'idle', now())
    ON CONFLICT (module) DO UPDATE SET last_sync_timestamp = excluded.last_sync_timestamp`, [new Date(Date.now() - jamLalu * 3_600_000).toISOString()]);
/** Log webhook uji di folder sementara (folderLogWebhook = folder kerja di luar kontainer). null = belum ada kabar. */
const LOG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "uji-nd-")), "webhook_events.log");
const kabarTerakhir = (jamLalu: number) => { const t = new Date(Date.now() - jamLalu * 3_600_000); fs.appendFileSync(LOG, ""); fs.utimesSync(LOG, t, t); };
const webhook = async (id: number) => (await hook.POST(new Request("http://uji.local/api/webhook/accurate", { method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "127.0.0.1" }, body: JSON.stringify([{ databaseId: 1, type: "SALES_INVOICE", uuid: randomUUID(),
        data: [{ salesInvoiceId: id, salesInvoiceNo: `INV/2612/ND${id}`, action: "WRITE" }] }]) }))).status;
const menitan = async () => (await route.GET(new Request("http://uji.local/api/cron/webhook-backfill?jeda=0", { headers: { authorization: `Bearer ${RAHASIA}` } }))).json() as Promise<Record<string, unknown>>;
const baca = (o?: Parameters<typeof nota.bacaNotaToko>[3]) => nota.bacaNotaToko("C-ND1", "CUSSONS", HARI, o);

/** POST ao-control asli sebagai admin (lingkup permintaan Next tiruan, pola fk-msm2-pg.test.ts): bayar satu nota tunai. */
async function bayar(fakturId: number, nominal: number) {
    const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
    const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true,
        value: async () => ({ user: { id: "u-admin", name: "Admin", role: "admin", email: "admin@uji.test" }, session: { id: "s" } }) });
    const ao = await import("../../app/api/form-kontrol/ao-control/route.ts");
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
    const req = new Request("http://app.test/api/form-kontrol/ao-control", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        salesCode: "S-ND", custCode: "C-ND1", principle: "CUSSONS", date, status: "not_order", noOrderReasonCode: "R01", tagihan: { status: "tertagih", nominal,
            cara: "tunai", fotoUrl: `/api/uploads/form-kontrol/${randomUUID()}.jpg`, nota: [{ fakturId, nomor: "x", nominal }] } }) });
    const unit = { type: "private-cache", phase: "render", headers: new Headers({ host: "app.test" }) };
    const r = await workAsyncStorage.run({ route: "/uji", forceStatic: false, dynamicShouldError: false } as never,
        () => workUnitAsyncStorage.run(unit as never, () => ao.POST(req)));
    return { status: r.status, ...await r.json() as { kode?: string; error?: string } };
}

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    for (const f of ["0036_supervisor_review", "0051_cabang_faktur"]) await pool.query(await readFile(new URL(`../../db/migrations/${f}.sql`, import.meta.url), "utf8"));
    await pasangKunjungan(pool);
    await pool.query("CREATE TABLE giro_event (id bigserial PRIMARY KEY, kunci text NOT NULL, jenis text NOT NULL, lembar jsonb NOT NULL)");
    await pool.query("CREATE TABLE kasir_pelunasan (database_id text, pelunasan_id bigint, nomor text, tanggal date, metode text, cheque_no text)");
    await pool.query("CREATE TABLE kasir_pelunasan_faktur (database_id text, pelunasan_id bigint, faktur_id bigint, invoice_payment numeric(18,2))");
    await pool.query(`INSERT INTO branch (id, name, default_branch, suspended, raw_data, last_update) VALUES (1, 'CUSSONS', false, false, '{}', '')`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name, raw_data, last_update, branch_id, branch_name, suspended)
        VALUES (11, 'C-ND1-CS', 'TOKO UJI', '{}', '', 1, 'CUSSONS', false)`);
    await pool.query(`INSERT INTO "user" (id, name, email, "emailVerified", role, "createdAt", "updatedAt") VALUES ('u-admin', 'Admin', 'admin@uji.test', true, 'admin', now(), now())`);
    await pool.query(`INSERT INTO access_group (id, name, created_at, updated_at) VALUES ('g-admin', 'Admin', now(), now())`);
    await pool.query(`INSERT INTO group_permission (group_id, permission_key) VALUES ('g-admin', 'form_kontrol.view'), ('g-admin', 'form_kontrol.submit')`);
    await pool.query(`INSERT INTO user_group (user_id, group_id, assigned_at) VALUES ('u-admin', 'g-admin', now())`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended, raw_data) VALUES (101, 'S-ND', 'SALES', 1, true, false, '{}')`);
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, principle, branch, accurate_linked, created_at, updated_at)
        VALUES ('p1', 'u1', 'S-ND', 'SALES', 'CUSSONS', 'CUSSONS', true, now(), now())`);
    delete process.env.LOCAL_AUTH_BYPASS;
    process.env.DATABASE_URL = u.toString();
    Object.assign(process.env, { CRON_SECRET: RAHASIA, ACCURATE_INVOICE_DB_ID: DB_FAKTUR, ACCURATE_SYNC_USER_ID: "uji-nd", ACCURATE_TOKEN_ENCRYPTION_KEY: "kunci-uji-nd" });
    dbMod = await import("../db.ts");
    const { upsertAccurateSession } = await import("../accurate-session.ts");
    await upsertAccurateSession("uji-nd", { accessToken: "t", sessionHost: "http://accurate.uji", sessionId: "s", databaseId: DB_FAKTUR });
    nota = await import("./nota-db.ts");
    route = await import("../../app/api/cron/webhook-backfill/route.ts");
    hook = await import("../../app/api/webhook/accurate/route.ts");
    process.chdir(path.dirname(LOG));
});

after(async () => {
    if (!PG_URL) return;
    globalThis.fetch = fetchAsli;
    await pool?.end();
    await dbMod?.pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});

// Cache: 1 sama, 2 sudah dicicil di Accurate, 3 lunas di cache tapi dibuka lagi, 4 belum ada di cache, 5 dihapus di Accurate, 6 lunas di Accurate.
beforeEach(async () => {
    if (!PG_URL) return;
    globalThis.fetch = palsu;
    [accurate, gagal, sekali, mati, panggilan] = [new Map([[1, 500_000], [2, 300_000], [3, 200_000], [4, 100_000], [6, 0]]), new Set(), new Set(), false, []];
    fs.writeFileSync(LOG, "");
    await pool.query("DELETE FROM sales_invoice");
    await pool.query("DELETE FROM sync_state");
    const baris = ([id, sisa]: number[]) => `(${id}, 'INV/2612/ND${id}', '01/12/2026', 'C-ND1-CS', 'TOKO UJI', 1000000, ${sisa}, 'x', '15/12/2026', '"{}"', '')`;
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, total_amount, outstanding, status, due_date, raw_data, last_update)
        VALUES ${[[1, 500_000], [2, 900_000], [3, 0], [5, 400_000], [6, 700_000]].map(baris).join(", ")}`);
});

test("sapuan menyamakan sisa lewat detail.do hanya untuk yang beda, lalu mencatat jam mulainya", { skip: pgSkip }, async () => {
    const sebelum = Date.now();
    const cek = await sapu("&check=1");
    assert.deepEqual([cek.bedaIds, cek.calonIds], [[2, 3, 4], [5, 6]]);
    assert.deepEqual([await jam(), panggilan], [null, ["list.do"]], "check=1 tidak mengubah apa pun");

    const h = await sapu();
    assert.equal(h.tuntas, true, JSON.stringify(h));
    assert.deepEqual([h.beda, h.calon, h.disegarkan, h.gone], [3, 2, 4, [5]]);
    assert.deepEqual(await cache(), { 1: 500_000, 2: 300_000, 3: 200_000, 4: 100_000, 6: 0 }, "hantu dibuang, sisanya sama dengan Accurate");
    assert.equal(panggilan.filter((p) => p === "detail.do").length, 5, "faktur 1 yang sudah sama tidak diminta");
    const t = Date.parse((await jam())!);
    assert.ok(t >= sebelum && t <= Date.now());

    panggilan = [];
    const lagi = await sapu();
    assert.deepEqual([lagi.tuntas, panggilan], [true, ["list.do"]], "tidak ada beda = tetap dicatat tuntas tanpa detail.do");
});

test("sapuan tidak tuntas (ada yang gagal, atau melebihi batas) tidak memajukan jam", { skip: pgSkip }, async () => {
    await setJam(20);
    const lama = await jam();
    gagal = new Set([2]);
    const h = await sapu();
    assert.deepEqual([h.ok, h.tuntas, (h.failed as { id: number }[]).map((f) => f.id)], [false, false, [2]]);
    assert.equal(panggilan.filter((p) => p === "detail.do").length, 6, "yang gagal dicoba sekali lagi");
    assert.equal(await jam(), lama);

    gagal = new Set(); accurate.set(1, 450_000);
    const k = await sapu("&limit=1");
    assert.deepEqual([k.tuntas, k.remaining], [false, 1]);
    assert.equal(await jam(), lama);
});

test("sapuan: gagal sesaat pulih pada putaran ulang = tuntas; Accurate mati di tengah = berhenti cepat, bukan menunggu semua faktur", { skip: pgSkip }, async () => {
    sekali = new Set([2]);
    const h = await sapu();
    assert.deepEqual([h.tuntas, h.failed, (await cache())[2]], [true, [], 300_000], JSON.stringify(h));

    await setJam(20);
    const lama = await jam();
    for (let id = 21; id <= 40; id++) accurate.set(id, 10_000);
    gagal = new Set([...accurate.keys()]);
    panggilan = [];
    const m = await sapu();
    assert.deepEqual([m.tuntas, m.remaining, panggilan.filter((p) => p === "detail.do").length], [false, 15, 5]);
    assert.equal(await jam(), lama);
});

test("webhook gagal menyegarkan sisa: ditandai, dicoba lagi penambal menitan sampai cache benar, lalu berhenti", { skip: pgSkip }, async () => {
    assert.equal(await webhook(2), 200);
    assert.equal((await cache())[2], 300_000);
    accurate.set(2, 50_000);
    gagal = new Set([2]);
    assert.notEqual(await webhook(2), 200);
    assert.equal((await cache())[2], 300_000, "masih sisa lama");
    assert.deepEqual(((await menitan()).failed as { id: number }[]).map((f) => f.id), [2], "Accurate masih gagal: tetap di antrean");
    gagal = new Set();
    await menitan();
    assert.equal((await cache())[2], 50_000);
    panggilan = [];
    await menitan();
    assert.deepEqual(panggilan, [], "sudah pulih: tidak diminta lagi tiap menit");
});

test("nota toko: sapuan berlaku = data kita tanpa Accurate; diminta langsung = Accurate", { skip: pgSkip }, async () => {
    await sapu();
    panggilan = [];
    const d = await baca();
    assert.deepEqual([d?.sumber, d?.ringkas.sisa, d?.dicocokkan === await jam(), panggilan], ["data", 1_100_000, true, []]);
    accurate.set(1, 50_000); // dibayar sesudah sapuan, webhook belum tiba
    const l = await baca({ baca: "accurate" });
    assert.deepEqual([l?.sumber, l?.nota.find((n) => n.id === 1)?.sisa, panggilan], ["accurate", 50_000, ["list.do"]]);
    const s = await baca({ baca: "sinkron" });
    assert.deepEqual([s?.sumber, panggilan.length], ["sinkron", 1]);
});

test("nota toko: sapuan basi atau belum pernah = Accurate langsung; Accurate mati = cache bertanda sinkron", { skip: pgSkip }, async () => {
    const tanpa = await baca();
    assert.deepEqual([tanpa?.sumber, tanpa?.dicocokkan, tanpa?.ringkas.sisa], ["accurate", null, 1_100_000]);
    await setJam(15);
    assert.equal((await baca())?.sumber, "accurate");
    await setJam(13);
    kabarTerakhir(4);
    assert.equal((await baca())?.sumber, "accurate", "webhook diam 4 jam: data kita tidak lagi mengikuti Accurate");
    kabarTerakhir(1);
    assert.equal((await baca())?.sumber, "data");
    mati = true;
    assert.equal((await baca())?.sumber, "data", "Accurate mati tidak mengganggu selama sapuan berlaku");
    const c = await baca({ baca: "accurate" });
    assert.deepEqual([c?.sumber, c?.ringkas.sisa], ["sinkron", 2_500_000], "cache apa adanya");
});

test("menyimpan pembayaran memeriksa Accurate langsung, bukan data kita", { skip: pgSkip }, async () => {
    await setJam(1); // sapuan berlaku; data kita masih 900.000 untuk faktur 2, Accurate sudah 300.000 (webhook belum tiba)
    assert.equal((await baca())?.nota.find((n) => n.id === 2)?.sisa, 900_000);
    panggilan = [];
    const lebih = await bayar(2, 900_000);
    assert.deepEqual([lebih.status, lebih.kode, panggilan], [409, "NOTA_TIDAK_COCOK", ["list.do"]], JSON.stringify(lebih));
    const pas = await bayar(2, 300_000);
    assert.equal(pas.kode, "FOTO_TIDAK_ADA", "sisa cocok -> lolos ke pemeriksaan berikutnya (berkas foto)");
});
