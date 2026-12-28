/* GET /api/promo-recap di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): SKEMA SEKALI-PAKAI (tabel disalin `LIKE public.*` + 0051,
 * search_path hanya skema itu, DROP di akhir). Sesi admin dipalsukan; route memakai `headers()` -> lingkup permintaan Next tiruan (pola
 * lib/supervisor-review/supervisor-review-pg.test.ts).
 * Dibuktikan: rekap SAMA PERSIS saat `cabang_faktur` kosong semua, terisi sebagian, dan terisi semua; cabang lain dan outlet bukan peserta PO
 * pertama tidak ikut; PO pertama di luar rentang tetap dikenali; faktur tanpa rincian terhitung. Data contoh generik. Tanpa env dilewati.
 * PROMO_RECAP_LAMA=<berkas route lama> ikut membandingkan dengan versi itu. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["user", "access_group", "user_group", "group_permission", "promo_rule", "promo_outlet", "discount_normalization", "invoice_outbox", "sales_invoice"];
const skema = `uji_rekap_${randomUUID().slice(0, 8)}`;
let admin: Pool, pool: Pool;
type Get = (req: unknown) => Promise<Response>;
let panggil: (get: Get, q: string) => Promise<Record<string, unknown>>;
let baru: Get, lama: Get | null = null;
let tutup: () => Promise<void>;

const KINO = "KINO NON FOOD";
const faktur = (id: number, tgl: string, cabang: string, customerNo: string, item: string, persen: string, extra: Record<string, unknown> = {}) => ({
    id, number: `INV/${id}`, transDate: tgl, customer: { customerNo, name: `TOKO ${customerNo}` }, branchName: cabang,
    detailItem: [{ id: id * 10, item: { no: item, name: item }, quantity: 2, quantityDefault: 2, unitPrice: 1000, itemDiscPercent: persen }], ...extra });
const FAKTUR = [
    faktur(1, "05/09/2026", KINO, "C-A-KN", "K1", "0+0+0+3"), // PO pertama A, jauh sebelum rentang rekap
    faktur(2, "03/12/2026", KINO, "C-A-KN", "K1", "0+0+0+3"), // PO kedua A: potongan 3% tak lagi sah
    faktur(3, "04/12/2026", KINO, "C-B-KN", "K1", "0+0+0+3"), // PO pertama B, di dalam rentang
    faktur(4, "04/12/2026", KINO, "C-C-KN", "K1", "0+0+0+3"), // bukan peserta
    faktur(5, "04/12/2026", KINO, "C-AB-KN", "K2", "5"), // awalan mirip peserta C-A
    faktur(6, "04/12/2026", "CABANG LAIN", "C-A-XX", "K1", "0+0+0+3"),
    { ...faktur(7, "05/12/2026", KINO, "C-A-KN", "K1", "0"), detailItem: undefined }, // jawaban list.do
    faktur(8, "31/01/2027", KINO, "C-A-KN", "K1", "0+0+0+3"), // di luar rentang
    faktur(9, "10/09/2026", "", "c-d-kn", "K1", "0+0+0+3"), // PO pertama D: faktur tanpa nama cabang, kode huruf kecil
    faktur(10, "06/12/2026", KINO, "C-D-KN", "K1", "0+0+0+3"), // PO kedua D
    faktur(11, "11/09/2026", "CABANG LAIN", "C-E-KN", "K1", "0+0+0+3"), // PO pertama E tercatat di cabang lain
    faktur(12, "06/12/2026", KINO, "C-E-KN", "K1", "0+0+0+3"), // PO kedua E
];

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING ALL)`);
    const url = new URL(PG_URL);
    url.searchParams.set("options", `-c search_path=${skema}`);
    process.env.DATABASE_URL = url.toString();
    delete process.env.LOCAL_AUTH_BYPASS;
    pool = new Pool({ connectionString: url.toString(), max: 1 });
    await pool.query(await readFile(new URL("../db/migrations/0051_cabang_faktur.sql", import.meta.url), "utf8"));
    await pool.query(`INSERT INTO "user" (id, name, email, "emailVerified", role, "createdAt", "updatedAt") VALUES ('u', 'Admin', 'a@uji.test', true, 'admin', now(), now())`);
    await pool.query(`INSERT INTO access_group (id, name, created_at, updated_at) VALUES ('g', 'Admin', now(), now())`);
    await pool.query(`INSERT INTO group_permission (group_id, permission_key) VALUES ('g', 'summary.view')`);
    await pool.query(`INSERT INTO user_group (user_id, group_id, assigned_at) VALUES ('u', 'g', now())`);
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
    const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
    const { NextRequest } = await import("next/server");
    const { auth } = await import("./auth.ts");
    const dbMod = await import("./db.ts");
    const { promoOutlet, promoRule } = await import("../db/schema.ts");
    const aturan = (o: Partial<typeof promoRule.$inferInsert>) => ({ principal: KINO, suratProgram: "BP1", promoLabel: "LISTING", promoGroupId: "", promoGroup: "G",
        itemCode: "K1", itemName: "K1", customerCode: "", periodStart: "2026-09-01", periodEnd: "2026-12-31", active: true, tierNo: 1, triggerQty: "0", triggerUnit: "PCS",
        benefitType: "DISC_PCT", benefitValue: "3", benefitUnit: "%", benefitBeban: "PRINCIPAL", note: "", importedBy: "uji", source: "excel", sourceRef: "uji",
        outletList: "BP1", outletListMode: "INCLUDE", firstPo: true, ...o });
    await dbMod.db.insert(promoRule).values([aturan({}), aturan({ suratProgram: "BP2", itemCode: "K2", outletList: "", firstPo: false, benefitValue: "5", benefitBeban: "DISTRIBUTOR" })]);
    await dbMod.db.insert(promoOutlet).values(["C-A", "C-B", "C-D", "C-E"].map((customerCode) => ({ listName: "BP1", customerCode, periodStart: "2026-09-01", periodEnd: "2026-12-31", importedBy: "uji" })) as (typeof promoOutlet.$inferInsert)[]);
    for (const f of FAKTUR) await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, raw_data) VALUES ($1, $2, $3, $4, to_jsonb($5::text))`,
        [f.id, f.number, f.transDate, f.customer.customerNo, JSON.stringify(f)]);
    Object.defineProperty(auth.api, "getSession", { configurable: true,
        value: async () => ({ user: { id: "u", name: "Admin", role: "admin", email: "a@uji.test" }, session: { id: "s" } }) });
    panggil = async (get, q) => {
        const unit = { type: "private-cache", phase: "render", headers: new Headers({ host: "app.test" }) };
        const res = await workAsyncStorage.run({ route: "/uji", forceStatic: false, dynamicShouldError: false } as never, () =>
            workUnitAsyncStorage.run(unit as never, () => get(new NextRequest(`http://app.test/api/promo-recap${q}`))));
        assert.equal(res.status, 200);
        return await res.json() as Record<string, unknown>;
    };
    baru = (await import("../app/api/promo-recap/route.ts")).GET as unknown as Get;
    if (process.env.PROMO_RECAP_LAMA) lama = ((await import(process.env.PROMO_RECAP_LAMA)) as { GET: Get }).GET;
    tutup = () => dbMod.pool.end();
});

after(async () => {
    if (!PG_URL) return;
    await pool?.end();
    await tutup?.();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});

test("PG Rekap Promo: hasil sama sebelum, selama, dan sesudah cabang_faktur terisi; PO pertama dinilai dari riwayat peserta", { skip: pgSkip }, async () => {
    const q = "?from=2026-12-01&to=2026-12-18";
    const kosong = await panggil(baru, q);
    assert.deepEqual([kosong.invoicesInRange, kosong.invoicesWithoutDetail], [8, 1]);
    type Baris = { invoiceNo: string; bucket: string; reason?: string };
    const rows = (kosong.recap as { rows: Baris[] }).rows;
    const bucket = (no: string) => rows.find((r) => r.invoiceNo === no)?.bucket;
    assert.equal(bucket("INV/3"), "principal", "PO pertama B");
    assert.equal(bucket("INV/2"), "unowned", "PO kedua A: pemberian pertamanya INV/1 (September), di luar rentang rekap");
    assert.equal(bucket("INV/4"), "unowned", "bukan peserta");
    assert.equal(bucket("INV/10"), "unowned", "PO pertama D ada di faktur tanpa nama cabang");
    assert.equal(bucket("INV/12"), "unowned", "PO pertama E ada di cabang lain");
    assert.equal(bucket("INV/5"), "distributor");
    assert.equal(bucket("INV/6"), undefined, "cabang lain tidak ikut");
    if (lama) assert.deepEqual(await panggil(lama, q), kosong, "sama dengan versi lama");

    await pool.query(`UPDATE sales_invoice SET cabang_faktur = (raw_data #>> '{}')::jsonb ->> 'branchName' WHERE id IN (1, 3, 6, 9)`);
    assert.deepEqual(await panggil(baru, q), kosong, "terisi sebagian");
    await pool.query(`UPDATE sales_invoice SET cabang_faktur = (raw_data #>> '{}')::jsonb ->> 'branchName' WHERE id <> 7`);
    assert.deepEqual(await panggil(baru, q), kosong, "terisi semua");
    assert.deepEqual(await panggil(baru, `${q}&principal=${encodeURIComponent(KINO)}`), { ...kosong, principal: KINO });
});
