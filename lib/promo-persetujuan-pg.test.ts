/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) persetujuan promo, lewat titik masuk asli. SKEMA SEKALI-PAKAI (LIKE public.* + 0059;
 * DROP di akhir). Yang dijaga: aturan hanya masuk gerbang sesudah SM lalu Accounting (tiga orang berbeda), yang dimuat = salinan yang disetujui,
 * peserta dibekukan, bukti yang berubah menahan, penghentian dan versi baru tidak menyentuh masa yang sudah lewat, pintu lain tertutup, mesin order = gerbang. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { barangNota, bridgeRows, type BridgeRow, type PublishedLetter, type SummaryProgram } from "./summary-bridge.ts";
import type { Simulation } from "./summary-simulation.ts";
import { IZIN_PROMO } from "./promo-persetujuan.ts";
import { witaToday } from "./beranda.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_promo_${randomUUID().slice(0, 8)}`, H = witaToday();
const hari = (n: number) => new Date(Date.parse(H) + n * 86_400_000).toISOString().slice(0, 10);
const orang = (id: string, ...izin: string[]) => ({ id, nama: id.toUpperCase(), email: `${id}@uji.invalid`, punya: (k: string) => izin.includes(k) });
const ADMIN = orang("adm", IZIN_PROMO.ajukan), SM = orang("sm", IZIN_PROMO.sm), ACC = orang("acc", IZIN_PROMO.accounting), SEMUA = orang("bos", ...Object.values(IZIN_PROMO));
const aturan = (x: Partial<BridgeRow> = {}): BridgeRow => ({ principal: "PRINSIPAL A", suratProgram: "S-1", promoLabel: "Program A", promoGroupId: "p1", promoGroup: "G", itemCode: "K-1", itemName: "BARANG 1", customerCode: "",
    periodStart: hari(-5), periodEnd: hari(10), active: true, tierNo: 1, triggerQty: "0", triggerUnit: "PCS", benefitType: "DISC_PCT", benefitValue: "3", benefitUnit: "%", benefitBeban: "PRINCIPAL", channel: "", outletList: "", outletListMode: "", firstPo: false, note: "", ...x });
const SIM: Simulation = { ok: true, suratProgram: "S-1", ruleCount: 1, groups: [], refused: [], notes: [], warnings: [], trial: { lines: 0, explained: 0, unexplained: [], noDiscount: 0 } };
let admin: Pool, pool: Pool, p: typeof import("./promo-persetujuan-db.ts"), n: Awaited<ReturnType<typeof muatRute>>;
/** Rute asli dengan sesi Admin lokal (NODE_ENV development + localhost), dijalankan di dalam lingkup permintaan Next tiruan. */
async function muatRute() {
    Object.assign(process.env, { NODE_ENV: "development", LOCAL_AUTH_BYPASS: "true", CRON_SECRET: "kunci-uji" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    return { ...await import("next/dist/server/app-render/work-async-storage.external.js"), ...await import("next/dist/server/app-render/work-unit-async-storage.external.js"),
        NextRequest: (await import("next/server")).NextRequest, XLSX: await import("xlsx"), aturan: await import("../app/api/promo-rule/route.ts"), excel: await import("../app/api/promo-recap/route.ts"),
        outlet: await import("../app/api/promo-outlet/route.ts"), disetujui: await import("../app/api/promo-rule/disetujui/route.ts") };
}
async function minta(rute: (r: never) => Promise<Response>, method: string, isi?: unknown, query = "", kepala: Record<string, string> = {}) {
    const form = isi instanceof FormData, store = { route: "/uji", forceStatic: false, dynamicShouldError: false }, unit = { type: "private-cache", phase: "render", headers: new Headers({ host: "localhost" }) };
    const r = new n.NextRequest(`http://localhost/uji${query}`, { method, headers: { ...(form ? {} : { "content-type": "application/json" }), ...kepala }, body: isi === undefined ? undefined : form ? isi : JSON.stringify(isi) });
    const h = await n.workAsyncStorage.run(store as never, () => n.workUnitAsyncStorage.run(unit as never, () => rute(r as never)));
    return { status: h.status, body: await h.json() };
}

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of ["promo_rule", "promo_outlet", "promo_letter_approval", "customer", "omzet_barang_hari", "principal_mapping", "principal_order_batch"]) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING ALL)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 3 });
    const ddl = await readFile(new URL("../db/migrations/0059_promo_pengajuan.sql", import.meta.url), "utf8");
    await pool.query(ddl); await pool.query(ddl); // idempoten
    process.env.DATABASE_URL = u.toString();
    p = await import("./promo-persetujuan-db.ts");
    n = await muatRute();
});
after(async () => { if (!PG_URL) return; await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });
beforeEach(async () => {
    if (!PG_URL) return;
    await pool.query("DELETE FROM promo_pengajuan; DELETE FROM promo_rule; DELETE FROM promo_outlet; DELETE FROM promo_letter_approval; DELETE FROM customer; DELETE FROM omzet_barang_hari");
    for (const d of ["d1", "d2", "d3"]) await pool.query("INSERT INTO promo_letter_approval (draft_id, confirmed, confirmed_by, file_name, file_hash, file_size) VALUES ($1, true, 'adm', 'bukti.pdf', $2, 10)", [d, `h-${d}`]);
});
const ajukan = async (rows: BridgeRow[], x: Partial<Parameters<typeof p.ajukanPromo>[0]> = {}, oleh = ADMIN) => p.ajukanPromo({ draftId: "d1", principal: "PRINSIPAL A", namaProgram: "Program A", rows, outlet: [], simulasi: SIM, catatan: "", ...x }, oleh);
const jadi = async (h: ReturnType<typeof ajukan>) => { const x = await h; assert.ok(!("galat" in x), JSON.stringify(x)); return x; };
const kode = (h: object) => ("galat" in h ? (h.galat as { status: number }).status : (h as { status: string }).status);
const isi = async () => (await pool.query(`SELECT surat_program || ' ' || item_code || ' ' || benefit_value || ' ' || source || ' ' || source_ref || ' ' || period_end || ' ' || active AS x FROM promo_rule ORDER BY 1`)).rows.map((r) => r.x as string);
const lulus = async (id: number, catatan = "") => { assert.equal(kode(await p.putuskanPromo(id, "setujui", catatan, SM)), "menunggu_accounting"); assert.equal(kode(await p.putuskanPromo(id, "setujui", catatan, ACC)), "disetujui"); };

test("PG promo: aturan baru masuk gerbang hanya sesudah SM lalu Accounting, dan jalur lain tidak tersentuh", { skip }, async () => {
    await pool.query("INSERT INTO promo_rule (principal, surat_program, item_code, benefit_type, benefit_value, period_start, period_end, source) VALUES ('PRINSIPAL A', 'X-9', 'K-9', 'DISC_PCT', '9', $1, $1, 'manual')", [H]);
    const awal = await isi(), a = await jadi(ajukan([aturan(), aturan({ itemCode: "K-2" })]));
    assert.deepEqual([a.versi, a.status, await isi()], [1, "menunggu_sm", awal]);
    assert.equal(kode(await p.putuskanPromo(a.id, "setujui", "", ACC)), 403);
    assert.equal(kode(await p.putuskanPromo(a.id, "setujui", "", SM)), "menunggu_accounting");
    assert.deepEqual(await isi(), awal, "SM saja belum cukup");
    assert.equal(kode(await p.putuskanPromo(a.id, "setujui", "", orang("sm", ...Object.values(IZIN_PROMO)))), 409, "SM tidak boleh merangkap Accounting");
    // Dua Accounting menekan bersamaan: satu yang menang.
    const dua = await Promise.all([p.putuskanPromo(a.id, "setujui", "", ACC), p.putuskanPromo(a.id, "setujui", "", orang("acc2", IZIN_PROMO.accounting))]);
    assert.deepEqual(dua.map(kode).sort(), [409, "disetujui"]);
    assert.deepEqual(await isi(), [`S-1 K-1 3 surat d1 ${hari(10)} true`, `S-1 K-2 3 surat d1 ${hari(10)} true`, ...awal]);
    assert.deepEqual([...await p.draftDimuat()], ["d1"]);
    assert.deepEqual([...await p.suratTerkendali(["S-1", "X-9"])], ["S-1"]);
    const r = (await pool.query("SELECT riwayat FROM promo_pengajuan WHERE id = $1", [a.id])).rows[0].riwayat as { aksi: string; oleh: string }[];
    assert.deepEqual(r.map((x) => x.aksi), ["ajukan", "setujui", "setujui"]);
});
test("PG promo: pengaju dengan izin lengkap pun tidak bisa menyetujui miliknya; CHECK basis data ikut menolak", { skip }, async () => {
    const a = await jadi(ajukan([aturan()], {}, SEMUA));
    assert.equal(kode(await p.putuskanPromo(a.id, "setujui", "", SEMUA)), 409);
    await assert.rejects(pool.query("UPDATE promo_pengajuan SET sm_oleh = 'bos', sm_pada = now(), status = 'menunggu_accounting' WHERE id = $1", [a.id]), /promo_pengajuan_sm/);
    await assert.rejects(pool.query("UPDATE promo_pengajuan SET status = 'disetujui' WHERE id = $1", [a.id]), /promo_pengajuan_disetujui/);
});
test("PG promo: tanpa bukti atau uji gagal = belum bisa diajukan", { skip }, async () => {
    await pool.query("UPDATE promo_letter_approval SET file_size = 0, file_hash = '' WHERE draft_id = 'd2'; UPDATE promo_letter_approval SET confirmed = false WHERE draft_id = 'd3'");
    assert.equal(kode(await ajukan([aturan()], { draftId: "d2" })), 409);
    assert.equal(kode(await ajukan([aturan()], { draftId: "d3" })), 409);
    assert.equal(kode(await ajukan([aturan()], { draftId: "tak-ada" })), 409);
    assert.equal(kode(await ajukan([aturan({ periodStart: hari(11) })])), 422, "periode terbalik");
    assert.equal(kode(await ajukan([aturan({ triggerQty: "5", triggerUnit: "KRT" })])), 422, "ambang karton");
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM promo_pengajuan")).rows[0].n, 0);
});
test("PG promo: peserta yang disetujui dibekukan; daftar asal yang berubah baru ikut sesudah diajukan ulang", { skip }, async () => {
    await pool.query("INSERT INTO promo_outlet (list_name, customer_code, period_start, period_end, tier) VALUES ('S-1', 'C-1', '2026-12-01', '2026-12-31', 'EMAS')");
    const a = await jadi(ajukan([aturan()]));
    const beku = (await pool.query("SELECT aturan, peserta FROM promo_pengajuan WHERE id = $1", [a.id])).rows[0];
    assert.deepEqual([beku.aturan[0].outletList, beku.aturan[0].outletListMode, beku.peserta], ["S-1", "INCLUDE", { "S-1": ["C-1|2026-12-01|2026-12-31"] }], "daftar bernama surat ikut terpasang");
    await pool.query("INSERT INTO promo_outlet (list_name, customer_code) VALUES ('S-1', 'C-2')");
    const r = await p.rincianPengajuan(a.id, SM);
    assert.ok(!("galat" in r)); assert.deepEqual(r.pesertaBerubah, { tambah: 1, kurang: 0 });
    await lulus(a.id);
    const pakai = async () => (await pool.query("SELECT r.outlet_list || ' ' || string_agg(o.customer_code || coalesce(' ' || o.period_end, '') || o.tier, ',' ORDER BY o.customer_code) AS x FROM promo_rule r JOIN promo_outlet o ON o.list_name = r.outlet_list GROUP BY r.outlet_list")).rows.map((x) => x.x);
    assert.deepEqual(await pakai(), [`S-1 #${a.id} C-1 2026-12-31EMAS`]);
    const b = await jadi(ajukan([aturan()]));
    assert.equal(b.status, "menunggu_sm", "peserta berubah = materi");
    const rb = await p.rincianPengajuan(b.id, SM);
    assert.ok(!("galat" in rb)); assert.deepEqual([rb.perubahan?.sama, rb.perubahan?.baru, rb.perubahan?.hilang], [1, 0, 0], "nama daftar beku bukan perubahan");
    await lulus(b.id);
    assert.deepEqual(await pakai(), [`S-1 #${b.id} C-1 2026-12-31EMAS,C-2`]);
});
test("PG promo: bukti berubah sejak diajukan = tidak bisa disetujui; sesudah dikembalikan, bukti baru dilihat SM lagi", { skip }, async () => {
    const a = await jadi(ajukan([aturan()]));
    assert.equal(await p.buktiTerkunci("d1"), true);
    await p.putuskanPromo(a.id, "setujui", "", SM);
    await pool.query("UPDATE promo_letter_approval SET file_hash = 'lain' WHERE draft_id = 'd1'");
    assert.equal(kode(await p.putuskanPromo(a.id, "setujui", "", ACC)), 409);
    assert.equal(kode(await p.putuskanPromo(a.id, "kembalikan", "bukti tidak sama dengan surat", ACC)), "dikembalikan");
    assert.equal(await p.buktiTerkunci("d1"), false);
    const b = await jadi(ajukan([aturan()]));
    assert.deepEqual([b.versi, b.status], [2, "menunggu_sm"]);
    assert.equal((await pool.query("SELECT status FROM promo_pengajuan WHERE id = $1", [a.id])).rows[0].status, "diganti");
});
test("PG promo: dikembalikan Accounting, isi sama = langsung Accounting; isi berubah = dari SM lagi", { skip }, async () => {
    const a = await jadi(ajukan([aturan()]));
    await p.putuskanPromo(a.id, "setujui", "", SM);
    assert.equal(kode(await p.putuskanPromo(a.id, "kembalikan", "nama program salah ketik", ACC)), "dikembalikan");
    const b = await jadi(ajukan([aturan({ promoLabel: "Program A betul" })]));
    assert.equal(b.status, "menunggu_accounting");
    assert.equal(kode(await p.putuskanPromo(b.id, "kembalikan", "persennya seharusnya empat", ACC)), "dikembalikan");
    assert.equal((await jadi(ajukan([aturan({ benefitValue: "4" })]))).status, "menunggu_sm");
});
const masa = async () => (await p.masaProgram()).map((x) => `${x.draft} ${x.program} ${x.mulai} ${x.akhir}`).sort();
const grup = async () => (await pool.query("SELECT promo_group || ' ' || item_code || ' ' || benefit_value || ' ' || period_start || ' ' || period_end || ' ' || active AS x FROM promo_rule ORDER BY period_start, 1")).rows.map((r) => r.x as string);
test("PG promo: hentikan memotong masa sampai kemarin; lanjutkan mulai hari ini saja, oleh orang ketiga", { skip }, async () => {
    const a = await jadi(ajukan([aturan(), aturan({ itemCode: "K-2", periodStart: hari(3) })]));
    await lulus(a.id);
    assert.equal(kode(await p.putuskanPromo(a.id, "hentikan", "pendek", ADMIN)), 422);
    assert.equal(kode(await p.putuskanPromo(a.id, "hentikan", "potongan di luar periode surat", ADMIN)), "dihentikan");
    assert.deepEqual(await grup(), [`G K-1 3 ${hari(-5)} ${hari(-1)} true`, `G K-2 3 ${hari(3)} ${hari(10)} false`]);
    assert.deepEqual([[...await p.draftDimuat()], await masa()], [[], [`d1 p1 ${hari(-5)} ${hari(-1)}`]], "mesin order ikut berhenti");
    // Diajukan ulang tanpa disetujui: tetap berhenti.
    const b = await jadi(ajukan([aturan(), aturan({ itemCode: "K-2", periodStart: hari(3) })]));
    assert.deepEqual([[...await p.draftDimuat()], await masa()], [[], [`d1 p1 ${hari(-5)} ${hari(-1)}`]]);
    assert.equal(kode(await p.putuskanPromo(b.id, "kembalikan", "belum jelas dari principal", SM)), "dikembalikan");
    assert.equal((await p.suratTerkendali(["S-1"])).size, 1, "masih dijaga persetujuan");
    assert.equal(kode(await p.putuskanPromo(a.id, "lanjutkan", "sudah dicek dengan principal", SM)), 403);
    assert.equal(kode(await p.putuskanPromo(a.id, "lanjutkan", "sudah dicek dengan principal", orang("adm", IZIN_PROMO.accounting))), 409);
    // Anggap dihentikan tiga hari lalu: tiga hari itu tetap tanpa potongan.
    await pool.query("UPDATE promo_rule SET period_end = $1 WHERE item_code = 'K-1'", [hari(-4)]);
    assert.equal(kode(await p.putuskanPromo(a.id, "lanjutkan", "sudah dicek dengan principal", ACC)), "disetujui");
    assert.deepEqual(await grup(), [`G [s.d. ${hari(-1)}] K-1 3 ${hari(-5)} ${hari(-4)} true`, `G K-1 3 ${hari(0)} ${hari(10)} true`, `G K-2 3 ${hari(3)} ${hari(10)} true`]);
    assert.deepEqual([...await p.draftDimuat()], ["d1"]);
    // Berhenti dan lanjut sekali lagi pada hari yang sama tidak menabrak kunci unik.
    assert.equal(kode(await p.putuskanPromo(a.id, "hentikan", "potongan di luar periode surat", ACC)), "dihentikan");
    assert.equal(kode(await p.putuskanPromo(a.id, "lanjutkan", "sudah dicek dengan principal", ACC)), "disetujui");
    assert.equal((await grup()).length, 3);
});
test("PG promo: versi baru berlaku mulai tanggalnya; masa sebelumnya tetap memakai aturan lama, berapa kali pun diganti", { skip }, async () => {
    await lulus((await jadi(ajukan([aturan(), aturan({ itemCode: "K-2" })]))).id);
    const b = await jadi(ajukan([aturan({ benefitValue: "5", periodStart: hari(0) })], { draftId: "d2" }));
    const r = await p.rincianPengajuan(b.id, SM);
    assert.ok(!("galat" in r)); assert.deepEqual([r.perubahan?.hilang, r.perubahan?.berubah.map((x) => [x.kode, x.dari, x.jadi])[0]], [1, ["K-1", "DISC_PCT:3", "DISC_PCT:5"]]);
    await lulus(b.id);
    const lama = `[s.d. ${hari(-1)}]`, dulu = [`G ${lama} K-1 3 ${hari(-5)} ${hari(-1)} true`, `G ${lama} K-2 3 ${hari(-5)} ${hari(-1)} true`];
    assert.deepEqual(await grup(), [...dulu, `G K-1 5 ${hari(0)} ${hari(10)} true`]);
    assert.deepEqual([[...await p.draftDimuat()], await masa()], [["d2"], [`d1 p1 ${hari(-5)} ${hari(-1)}`, `d2 p1 ${hari(0)} ${hari(10)}`]], "mesin order: 3% sampai kemarin, 5% mulai hari ini");
    await lulus((await jadi(ajukan([aturan({ benefitValue: "6", periodStart: hari(2) })], { draftId: "d3" }))).id);
    assert.deepEqual(await grup(), [...dulu, `G [s.d. ${hari(1)}] K-1 5 ${hari(0)} ${hari(1)} true`, `G K-1 6 ${hari(2)} ${hari(10)} true`]);
    // Revisi yang berlaku surut (Q93) mengganti seluruh masa yang ditutupnya, termasuk sisa versi lama.
    await lulus((await jadi(ajukan([aturan({ benefitValue: "7", periodStart: hari(-3) })], { draftId: "d2" }))).id);
    assert.deepEqual(await grup(), [`G [s.d. ${hari(-4)}] K-1 3 ${hari(-5)} ${hari(-4)} true`, `G [s.d. ${hari(-4)}] K-2 3 ${hari(-5)} ${hari(-4)} true`, `G K-1 7 ${hari(-3)} ${hari(10)} true`]);
});
test("PG promo: hentikan versi yang baru mulai nanti juga menghentikan sisa versi lama yang sedang berjalan", { skip }, async () => {
    await lulus((await jadi(ajukan([aturan()]))).id);
    const b = await jadi(ajukan([aturan({ benefitValue: "5", periodStart: hari(5) })], { draftId: "d2" })); await lulus(b.id);
    assert.deepEqual(await masa(), [`d1 p1 ${hari(-5)} ${hari(4)}`, `d2 p1 ${hari(5)} ${hari(10)}`]);
    assert.equal(kode(await p.putuskanPromo(b.id, "hentikan", "program dicabut principal", ACC)), "dihentikan");
    assert.deepEqual(await masa(), [`d1 p1 ${hari(-5)} ${hari(-1)}`]);
    assert.equal(kode(await p.putuskanPromo(b.id, "lanjutkan", "ternyata tetap berlaku", ACC)), "disetujui");
    assert.deepEqual(await masa(), [`d1 p1 ${hari(-5)} ${hari(-1)}`, `d2 p1 ${hari(5)} ${hari(10)}`], "hanya isi versi ini yang dilanjutkan");
});
test("PG promo: potongan tingkat nota yang dilebur jembatan tetap dikenal mesin order untuk semua programnya", { skip }, async () => {
    const program = (id: string, kode: string): SummaryProgram => ({ id, name: id, surat_program: "S-1", kelompok: id, start: hari(-5), end: hari(10), codes: [kode], unit: "PCS", threshold: "value", tiers: [{ minimum: 100000, rupiah: 5000, rupiah_mode: "once" }] } as unknown as SummaryProgram);
    const programs = [program("p1", "K-1"), program("p2", "K-2"), program("p3", "K-3")];
    const { rows } = bridgeRows({ draftId: "d1", principal: "PRINSIPAL A", suratProgram: "S-1", promoLabel: "A", promoGroup: "", programs, itemNames: {}, settlement: "", beban: "PRINCIPAL", outletCodes: [] } as unknown as PublishedLetter);
    assert.equal(rows.length, 1);
    const nota = { "S-1": ["K-1", "K-2", "K-3"] };
    assert.deepEqual(barangNota(rows, programs), nota);
    // Barangnya bertambah tanpa mengubah satu baris aturan pun: tetap materi, jadi SM memeriksa lagi.
    const a = await jadi(ajukan(rows, { barangNota: { "S-1": ["K-1"] } }));
    await p.putuskanPromo(a.id, "setujui", "", SM); await p.putuskanPromo(a.id, "kembalikan", "barangnya kurang dua", ACC);
    const b = await jadi(ajukan(rows, { barangNota: nota })), r = await p.rincianPengajuan(b.id, SM);
    assert.ok(!("galat" in r)); assert.equal(b.status, "menunggu_sm"); assert.match(r.simulasi.notes.join(), /belanja 3 barang: K-1, K-2, K-3/);
    await lulus(b.id);
    assert.deepEqual(await masa(), ["p1", "p2", "p3"].map((x) => `d1 ${x} ${hari(-5)} ${hari(10)}`));
});
test("PG promo: versi baru untuk sebagian surat tidak menyentuh surat lain dari pengajuan lama", { skip }, async () => {
    const a = await jadi(ajukan([aturan(), aturan({ suratProgram: "S-2", itemCode: "K-5", promoGroupId: "p2" })]));
    await lulus(a.id);
    await lulus((await jadi(ajukan([aturan({ benefitValue: "5" })], { draftId: "d2" }))).id);
    assert.deepEqual(await isi(), [`S-1 K-1 5 surat d2 ${hari(10)} true`, `S-2 K-5 3 surat d1 ${hari(10)} true`]);
    assert.deepEqual(await masa(), [`d1 p2 ${hari(-5)} ${hari(10)}`, `d2 p1 ${hari(-5)} ${hari(10)}`], "program S-1 dari d1 tidak dipakai order lagi");
    assert.equal(kode(await p.putuskanPromo(a.id, "hentikan", "surat S-2 dicabut principal", ACC)), "dihentikan");
    assert.deepEqual(await isi(), [`S-1 K-1 5 surat d2 ${hari(10)} true`, `S-2 K-5 3 surat d1 ${hari(-1)} true`], "S-1 milik versi baru tidak ikut");
    assert.equal(kode(await p.putuskanPromo(a.id, "lanjutkan", "surat S-2 ternyata berlaku", ACC)), "disetujui");
    assert.deepEqual((await isi()).filter((x) => x.startsWith("S-1")), [`S-1 K-1 5 surat d2 ${hari(10)} true`]);
    const r = await p.rincianPengajuan(a.id, ACC); assert.ok(!("galat" in r)); assert.deepEqual([r.surat, r.suratMilik], [["S-1", "S-2"], ["S-2"]]);
    // Surat terakhirnya diambil versi lain (dari publikasi yang sama): pengajuan lama tidak memegang apa pun lagi.
    await lulus((await jadi(ajukan([aturan({ suratProgram: "S-2", itemCode: "K-5", benefitValue: "4", promoGroupId: "p2" })]))).id);
    assert.equal((await pool.query("SELECT status FROM promo_pengajuan WHERE id = $1", [a.id])).rows[0].status, "diganti");
    const c = await jadi(ajukan([aturan({ benefitValue: "6" }), aturan({ suratProgram: "S-2", itemCode: "K-5" })], { draftId: "d3" }));
    await lulus(c.id);
    assert.deepEqual((await pool.query("SELECT id::int, status FROM promo_pengajuan ORDER BY id")).rows.map((x) => x.status), ["diganti", "diganti", "diganti", "disetujui"]);
});
test("PG promo: aturan ketikan dan Excel surat yang sama disebut ke pemeriksa lalu diganti isi yang disetujui", { skip }, async () => {
    for (const [i, src] of [["K-1", "manual"], ["K-8", "excel"]]) await pool.query("INSERT INTO promo_rule (principal, surat_program, promo_group, item_code, benefit_type, benefit_value, period_start, period_end, source) VALUES ('PRINSIPAL A', 'S-1', 'G', $1, 'DISC_PCT', '9', $2, $3, $4)", [i, hari(-5), hari(10), src]);
    const a = await jadi(ajukan([aturan()])), r = await p.rincianPengajuan(a.id, SM);
    assert.ok(!("galat" in r)); assert.match(r.simulasi.notes[0], /^2 aturan surat ini yang diketik/); assert.equal(r.perubahan?.hilang, 1);
    await lulus(a.id);
    assert.deepEqual(await isi(), [`S-1 K-1 3 surat d1 ${hari(10)} true`]);
});
test("PG promo: tabrakan dengan surat lain wajib beralasan; hanya bila tokonya bisa sama", { skip }, async () => {
    await pool.query("INSERT INTO promo_outlet (list_name, customer_code) VALUES ('L1', 'C-1'), ('L2', 'C-2')");
    await lulus((await jadi(ajukan([aturan({ suratProgram: "S-9", benefitValue: "8", outletList: "L1", outletListMode: "INCLUDE" })], { draftId: "d2" }))).id);
    const beda = await jadi(ajukan([aturan({ outletList: "L2", outletListMode: "INCLUDE" })]));
    assert.equal(kode(await p.putuskanPromo(beda.id, "setujui", "", SM)), "menunggu_accounting", "pesertanya beda toko");
    const a = await jadi(ajukan([aturan({ outletList: "L1", outletListMode: "INCLUDE" })]));
    const h = await p.putuskanPromo(a.id, "setujui", "", SM);
    assert.equal(kode(h), 422); assert.match(JSON.stringify(h), /S-9: 1 barang/);
    await lulus(a.id, "surat S-9 berakhir lebih awal menurut principal");
});
test("PG promo: outlet dari publikasi baru ditulis saat disetujui; dampak menghitung faktur toko peserta saja", { skip }, async () => {
    await pool.query("INSERT INTO customer (id, \"customerNo\", name, raw_data, last_update, category_name) VALUES (1, 'C-1-KN', 'A', '{}', '', 'TT'), (2, 'C-2-KN', 'B', '{}', '', 'TT'), (3, 'C-3-KN', 'C', '{}', '', 'MT')");
    for (const [c, i, t] of [["C-1-KN", "K-1", -2], ["C-1-KN", "K-1", -9], ["C-2-KN", "K-1", -2], ["C-3-KN", "K-1", -2], ["C-1-KN", "K-7", -2]] as const)
        await pool.query("INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ($1, 'PRINSIPAL A', 1, $2, $3, 1000, 1, 2)", [hari(t), c, i]);
    const outlet = [{ listName: "S-1", customerCode: "C-1", customerName: "A", sourceCode: "" }, { listName: "S-1", customerCode: "C-3", customerName: "C", sourceCode: "" }];
    const a = await jadi(ajukan([aturan({ outletList: "S-1", outletListMode: "INCLUDE", channel: "GT" })], { outlet }));
    const r = await p.rincianPengajuan(a.id, ACC);
    assert.ok(!("galat" in r)); assert.deepEqual(r.dampak, { mulai: hari(-5), baris: 2, nilai: 1000, toko: 1, barang: 1 });
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM promo_outlet")).rows[0].n, 0);
    await lulus(a.id);
    assert.deepEqual((await pool.query("SELECT list_name || ' ' || customer_code || ' ' || customer_name AS x FROM promo_outlet ORDER BY 1")).rows.map((x) => x.x), [`S-1 #${a.id} C-1 A`, `S-1 #${a.id} C-3 C`]);
    const d = await p.daftarPengajuan(SM);
    assert.deepEqual([d.length, d[0].mulai, d[0].akhir, d[0].jumlahAturan, d[0].giliranSaya], [1, hari(-5), hari(10), 1, false]);
});
test("PG promo: tarif khusus toko tidak ikut diganti dan disebut; nomor surat milik principal lain menahan", { skip }, async () => {
    const tambah = (principal: string, toko: string) => pool.query("INSERT INTO promo_rule (principal, surat_program, item_code, customer_code, benefit_type, benefit_value, period_start, period_end, source) VALUES ($1, 'S-1', '', $2, 'DISC_PCT', '2', $3, $4, 'manual')", [principal, toko, hari(-5), hari(10)]);
    await tambah("PRINSIPAL A", "C-1");
    const a = await jadi(ajukan([aturan()])), r = await p.rincianPengajuan(a.id, SM);
    assert.ok(!("galat" in r)); assert.match(r.simulasi.notes.join(), /1 tarif khusus toko/);
    await p.putuskanPromo(a.id, "setujui", "", SM);
    await tambah("PRINSIPAL B", "");
    assert.equal(kode(await p.putuskanPromo(a.id, "setujui", "", ACC)), 409);
    assert.equal(kode(await ajukan([aturan()], { draftId: "d2" })), 409);
    await pool.query("DELETE FROM promo_rule WHERE principal = 'PRINSIPAL B'");
    assert.equal(kode(await p.putuskanPromo(a.id, "setujui", "", ACC)), "disetujui");
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM promo_rule WHERE customer_code = 'C-1'")).rows[0].n, 1);
});
test("PG promo: aturan surat yang disetujui tidak bisa ditambah, diubah, atau dihapus lewat Aturan Promo, dengan nama principal apa pun", { skip }, async () => {
    await lulus((await jadi(ajukan([aturan()]))).id);
    const awal = await isi(), id = (await pool.query("SELECT id::int FROM promo_rule")).rows[0].id;
    const ketik = { principal: "PRINSIPAL A", suratProgram: "S-1", promoGroup: "LAIN", itemCode: "K-1", benefitType: "DISC_PCT", benefitValue: "50", benefitBeban: "PRINCIPAL", periodStart: hari(-5), periodEnd: hari(10), tierNo: 1 };
    for (const [apa, h] of Object.entries({
        tambah: await minta(n.aturan.POST, "POST", ketik), principalLain: await minta(n.aturan.POST, "POST", { ...ketik, principal: "PRINSIPAL B" }),
        ubah: await minta(n.aturan.PATCH, "PATCH", { ...ketik, id }), pindahSurat: await minta(n.aturan.PATCH, "PATCH", { ...ketik, id, suratProgram: "S-7", principal: "PRINSIPAL B" }),
        hapus: await minta(n.aturan.DELETE, "DELETE", undefined, `?ids=${id}`),
    })) { assert.equal(h.status, 409, `${apa}: ${JSON.stringify(h.body)}`); assert.match(h.body.error, /S-1/); }
    assert.deepEqual(await isi(), awal);
    assert.equal((await minta(n.aturan.POST, "POST", { ...ketik, suratProgram: "S-7" })).status, 200, "surat lain tetap bisa diketik");
});
test("PG promo: baris surat lama yang dibetulkan tetap dikenal mesin order; yang pindah surat atau jadi tarif satu toko tidak", { skip }, async () => {
    const baru = async (src = "surat") => (await pool.query("INSERT INTO promo_rule (principal, surat_program, promo_group_id, item_code, benefit_type, benefit_value, period_start, period_end, source, source_ref) VALUES ('PRINSIPAL A', 'S-1', 'p9', 'K-1', 'DISC_PCT', '3', $1, $2, $3, 'd9') RETURNING id::int", [hari(-5), hari(10), src])).rows[0].id;
    const ubah = async (id: number, x: object = {}) => { const h = await minta(n.aturan.PATCH, "PATCH", { id, principal: "PRINSIPAL A", suratProgram: "S-1", promoGroupId: "p1", itemCode: "K-1", benefitType: "DISC_PCT", benefitValue: "4", benefitBeban: "PRINCIPAL", periodStart: hari(-5), periodEnd: hari(3), tierNo: 1, ...x }); assert.equal(h.status, 200, JSON.stringify(h.body)); };
    const id = await baru();
    for (const ulang of [1, 2]) { await ubah(id); assert.deepEqual([await isi(), await masa(), [...await p.draftDimuat()]], [[`S-1 K-1 4 manual d9 ${hari(3)} true`], [`d9 p9 ${hari(-5)} ${hari(3)}`], ["d9"]], `ulang ${ulang}: program dari kiriman layar diabaikan`); }
    for (const x of [{ customerCode: "C-1" }, { suratProgram: "S-8" }]) { await pool.query("DELETE FROM promo_rule"); await ubah(await baru(), x); assert.deepEqual([await masa(), (await isi())[0].split(" ")[4]], [[], ""], JSON.stringify(x)); }
    await pool.query("DELETE FROM promo_rule"); await ubah(await baru("excel")); assert.deepEqual(await masa(), [], "nama berkas Excel bukan publikasi");
    // Tarif satu toko yang masih membawa asal publikasi (data lama) tidak membuka program untuk semua toko.
    await pool.query("UPDATE promo_rule SET source = 'manual', source_ref = 'd9', customer_code = 'C-1'");
    assert.deepEqual(await masa(), []);
});
test("PG promo: impor Excel melewati surat yang disetujui, menyebutnya, dan tetap memuat surat lain", { skip }, async () => {
    await lulus((await jadi(ajukan([aturan()]))).id);
    const awal = await isi(), buku = n.XLSX.utils.book_new();
    const baris = (surat: string, barang: string) => ({ SURAT_PROGRAM: surat, PROMO_GROUP: "X", KODE_BARANG: barang, PERIOD_START: hari(-5), PERIOD_END: hari(10), BENEFIT_TYPE: "DISC_PCT", BENEFIT_VALUE: "50", TIER_NO: 1 });
    n.XLSX.utils.book_append_sheet(buku, n.XLSX.utils.json_to_sheet([baris("S-1", "K-1"), baris("S-7", "K-7")]), "Detail");
    const unggah = async (apply: string, principal: string) => { const f = new FormData(); f.set("file", new File([n.XLSX.write(buku, { type: "buffer", bookType: "xlsx" })], "a.xlsx")); f.set("apply", apply); f.set("principal", principal); return minta(n.excel.POST, "POST", f); };
    const lihat = await unggah("false", "PRINSIPAL A");
    assert.deepEqual([lihat.status, lihat.body.rows], [200, 1]); assert.match(lihat.body.issues[0], /^Dilewati: .*S-1/);
    for (const x of ["PRINSIPAL A", "PRINSIPAL B"]) assert.deepEqual([(await unggah("true", x)).body.applied, (await isi()).filter((r) => r.startsWith("S-1"))], [true, awal], x);
    assert.equal((await isi()).filter((r) => r.startsWith("S-7 K-7 50 excel")).length, 2);
});
test("PG promo: daftar toko yang disetujui tidak bisa diubah satu orang; daftar asalnya bebas dan belum berpengaruh", { skip }, async () => {
    await pool.query("INSERT INTO customer (id, \"customerNo\", name, raw_data, last_update, category_name) VALUES (1, 'C-1-KN', 'A', '{}', '', 'TT'), (2, 'C-2-KN', 'B', '{}', '', 'TT'); INSERT INTO promo_outlet (list_name, customer_code) VALUES ('S-1', 'C-1')");
    const a = await jadi(ajukan([aturan()])); await lulus(a.id);
    const beku = `S-1 #${a.id}`, id = (await pool.query("SELECT id::int FROM promo_outlet WHERE list_name = $1", [beku])).rows[0].id;
    const berkas = new FormData(); berkas.set("file", new File(["x"], "a.csv")); berkas.set("listName", beku.toLowerCase());
    for (const [apa, h] of Object.entries({
        tambah: await minta(n.outlet.POST, "POST", { listName: beku, codes: "C-2" }), unggah: await minta(n.outlet.POST, "POST", berkas), ubah: await minta(n.outlet.PATCH, "PATCH", { id, active: false }),
        ubahTeks: await minta(n.outlet.PATCH, "PATCH", { id: String(id), active: false }), periode: await minta(n.outlet.PATCH, "PATCH", { aksi: "periode", ids: [id], periodStart: hari(-90), periodEnd: hari(90) }),
        periodeDaftar: await minta(n.outlet.PATCH, "PATCH", { aksi: "periode", listName: ` ${beku} `, periodStart: hari(-90), periodEnd: hari(90) }), hapus: await minta(n.outlet.DELETE, "DELETE", undefined, `?ids=${id}`),
        tunjuk: await minta(n.outlet.PATCH, "PATCH", { aksi: "tunjuk", listName: "LAIN", suratProgram: "S-1", paksa: true }),
    })) assert.equal(h.status, 409, `${apa}: ${JSON.stringify(h.body)}`);
    assert.equal((await minta(n.outlet.POST, "POST", { listName: "S-1", codes: "C-2" })).body.ditambah, 1, "daftar asal bebas diubah");
    const baca = async () => (await pool.query("SELECT customer_code || ' ' || active || ' ' || coalesce(period_start::text, '-') AS x FROM promo_outlet WHERE list_name = $1", [beku])).rows.map((x) => x.x);
    assert.deepEqual(await baca(), ["C-1 true -"]);
    const { body } = await minta(n.outlet.GET, "GET");
    assert.deepEqual(body.lists.map((x: { name: string; members: number; linked: { suratProgram: string }[] }) => [x.name, x.members, x.linked.map((l) => l.suratProgram)]), [["S-1", 2, ["S-1"]]], "daftar beku tidak tampil dobel; daftar asal tetap tampak terpakai");
});
test("PG promo: rute untuk mesin order hanya menjawab kunci layanan", { skip }, async () => {
    await lulus((await jadi(ajukan([aturan()]))).id);
    assert.equal((await minta(n.disetujui.GET as never, "GET")).status, 401);
    assert.deepEqual((await minta(n.disetujui.GET as never, "GET", undefined, "", { authorization: "Bearer kunci-uji" })).body, { ok: true, program: [{ draft: "d1", program: "p1", mulai: hari(-5), akhir: hari(10) }] });
});
