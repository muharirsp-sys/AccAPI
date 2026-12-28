/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) isi gudang. SKEMA SEKALI-PAKAI (LIKE public.* + 0075; DROP di akhir), route ASLI, sesi Better Auth dan Accurate dipalsukan.
 * Yang dijaga: petugas tidak melihat stok komputer, pemutus bukan pelapor, penyetuju bukan penghitung (juga di database), barang bermasalah tidak bisa dipesan, sisa per tanggal hanya turun,
 * LPB dipasangkan otomatis hanya bila sama persis dan hanya sebanyak itu yang menjadi stok, transaksi di tengah hitungan tidak menjadi selisih, stok tidak bisa ditebak dari penolakan, dan kirim ulang tidak menggandakan. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_gudang_${randomUUID().slice(0, 8)}`, ASAL = "http://accurate.uji";
const TABEL = ["user", "user_group", "group_permission", "branch", "item", "customer", "kontrol_audit_log", "sync_state", "accurate_oauth_session", "omzet_barang_hari", "omzet_hari_status", "sales_return", "retur_barang", "invoice_outbox", "invoice_outbox_event", "kasus", "kasus_bantuan", "kasus_petugas"];
type Obj = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- jawaban rute dibaca longgar di uji
type J = { kode: number; error?: string } & Record<string, any>;
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/gudang/route.ts"), foto: typeof import("../../app/api/gudang/foto/[file]/route.ts");
let cermin: typeof import("./cermin.ts"), hitungMod: typeof import("./hitung.ts"), stokDb: typeof import("../stok/db.ts"), sedia: typeof import("./persediaan.ts");
let sesi: { id: string; name: string } | null = null;
const fetchAsli = globalThis.fetch, dok = new Map<string, Obj>(), creds = { accessToken: "t", sessionHost: ASAL, sessionId: "s" } as never;
let accurateMati = false;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const hari = (n: number) => { const d = new Date(`${HARI}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dmy = (t: string) => t.split("-").reverse().join("/");
const sebagai = (id: string | null) => { sesi = id ? { id, name: id.toUpperCase() } : null; };
const bungkus = async (r: Response): Promise<J> => ({ ...await r.json(), kode: r.status });
const get = async (id: string, kueri: string) => { sebagai(id); return bungkus(await rute.GET(new Request(`http://app.test/api/gudang?${kueri}`))); };
/** Keadaan catatan bermasalah seperti yang tampil di layar saat ini. */
const dilihat = async (id: unknown) => { const { daftarMasalah } = await import("./db.ts"); return typeof id === "string" ? (await Promise.all(["GD01", "GD02"].map((g) => daftarMasalah(g, false)))).flat().find((m) => m.id === id)?.versi : undefined; };
const post = async (id: string, aksi: string, b: object = {}) => { if (/^masalah_(putus|selesai)$/.test(aksi) && !("dilihat" in b)) b = { ...b, dilihat: await dilihat((b as { id?: unknown }).id) }; if (aksi === "datang_lpb" && !("dilihat" in b)) b = { ...b, dilihat: (await q("SELECT status FROM gudang_datang WHERE id = $1", [(b as { id: string }).id]))[0]?.status }; sebagai(id); return bungkus(await rute.POST(new Request("http://app.test/api/gudang", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ aksi, ...b }) }))); };
const lapor = async (id: string, data: object, berkas?: Blob) => { sebagai(id); const fd = new FormData(); fd.set("data", JSON.stringify(data)); if (berkas) fd.set("foto", berkas, "a.jpg"); return bungkus(await rute.POST(new Request("http://app.test/api/gudang", { method: "POST", body: fd }))); };
const ok = async (p: Promise<J>) => { const r = await p; assert.equal(r.kode, 200, r.error); return r; };
const tolak = async (p: Promise<J>, kode: number, pesan: RegExp) => { const r = await p; assert.equal(r.kode, kode, JSON.stringify(r)); assert.match(r.error ?? "", pesan); };
const setStok = (no: string, n: number | null) => q(`UPDATE item SET quantity = $2 WHERE no = $1`, [no, n]);
const lot = (no: string, gudang = "GD01") => q(`SELECT kedaluwarsa::text AS k, sisa::float8 AS n FROM gudang_isi WHERE item_no = $1 AND gudang = $2 AND NOT tutup ORDER BY kedaluwarsa NULLS FIRST, id`, [no, gudang]);
const bisa = async (no: string) => { await stokDb.alokasiBerjalan(true); return (await stokDb.tersedia([no], { semua: true } as never)).barang[no].bisa; };
const lpb = (id: number, nomor: string, isi: [string, number][], gudang = "GD01", t = HARI): Obj => ({ id, number: nomor, transDate: dmy(t), vendor: { name: "PT PEMASOK" }, branch: { name: "DIVISI A" },
    detailItem: isi.map(([no, n], i) => ({ id: id * 100 + i, item: { no, name: `BARANG ${no}` }, quantity: n, unitRatio: 1, quantityDefault: n, warehouse: { name: gudang }, purchaseOrder: { number: "PO-1" } })) });
const pindah = (id: number, nomor: string, asal: string, tujuan: string, isi: [string, number][], status = "SENDING", t = HARI): Obj => ({ id, number: nomor, transDate: dmy(t), itemTransferType: "TRANSFER_OUT", itemTransferOutStatus: status, warehouse: { name: asal }, referenceWarehouse: { name: tujuan },
    detailItem: isi.map(([no, n], i) => ({ id: i + 1, item: { no, name: `BARANG ${no}` }, quantity: n, unitRatio: 1, receivedQuantity: status === "FULL_RECEIVED" ? n : 0 })) });
const returBeli = (id: number, nomor: string, isi: [string, number][], t = HARI): Obj => ({ id, number: nomor, transDate: dmy(t), detailItem: isi.map(([no, n], i) => ({ id: i + 1, item: { no }, warehouse: { name: "GD01" }, quantity: n, unitRatio: 1, quantityDefault: n })) });
const sesuai = (id: number, nomor: string, isi: [string, number][], t = HARI): Obj => ({ id, number: nomor, transDate: dmy(t), detailItem: isi.map(([no, n], i) => ({ id: i + 1, item: { no }, warehouse: { name: "GD01" }, quantity: Math.abs(n), unitRatio: 1, itemAdjustmentType: n < 0 ? "ADJUSTMENT_OUT" : "ADJUSTMENT_IN" })) });
const simpanDok = (jalur: string, d: Obj) => { dok.set(`${jalur}#${d.id}`, d); dok.set(`${jalur}#${d.number}`, d); return Number(d.id); };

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
    const baca = (n: string) => readFile(new URL(`../../db/migrations/${n}.sql`, import.meta.url), "utf8"), ddl = await baca("0075_gudang");
    await pool.query(await baca("0062_pusat_barang")); await pool.query(await baca("0069_stok_order"));
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "gudang")!;
    assert.equal((await pool.query(m.sudahAda)).rowCount, 0, "belum ada");
    await pool.query(ddl); await pool.query(ddl); // idempoten
    await pool.query(await baca("0077_pembelian")); // harga per baris LPB
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1);
    const rapi = (s: string) => s.slice(s.indexOf("SET lock_timeout")).replace(/\s+/g, " ").trim();
    assert.equal(rapi(m.sql), rapi(ddl), "entri migrate-pg sama dengan berkas 0075");
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'DIVISI A', false, false), (2, 'DIVISI B', false, false)`);
    for (const [id, ...izin] of [["lihat", "gudang.lihat"], ["andi", "gudang.catat"], ["budi", "gudang.catat"], ["cici", "gudang.catat"], ["kepala", "gudang.atur"], ["rangkap", "gudang.atur", "gudang.catat", "gudang.setuju"], ["akun", "gudang.setuju"], ["luar", "order.view"]]) {
        await q(`INSERT INTO "user" (id, name, email, role) VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff')`, [id]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [id]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [id, k]);
    }
    const barang: [string, string, number, number | null][] = [["A", "SABUN CONTOH", 1, 240], ["B", "SAMPO CONTOH", 1, 100], ["C", "BISKUIT CONTOH", 2, 60], ["D", "TEH CONTOH", 1, -5], ["E", "KOPI CONTOH", 1, 50], ["F", "GULA CONTOH", 1, 9000], ["G", "GARAM CONTOH", 1, 30], ["H", "SUSU CONTOH", 1, null], ["Z", "BARANG BARU", 1, 0],
        ["K1", "KECAP CONTOH", 1, 0], ["K2", "SAUS CONTOH", 1, 0], ["K3", "MADU CONTOH", 1, 20], ["K4", "SIRUP CONTOH", 1, 100], ["K5", "KEJU CONTOH", 1, 60], ["K6", "MENTEGA CONTOH", 1, 40], ...["L1", "L2", "L3", "L4", "L5", "L6", "L7", "L8", "M1", "M2", "M3", "M4", "M5", "M6"].map((x): [string, string, number, number] => [x, `ISI ${x}`, 1, 0])];
    // Seluruh stok dianggap baru dibaca, supaya sisa langsung mengikuti stok; yang belum terbaca punya ujinya sendiri.
    await q(`INSERT INTO sync_state (module, last_sync_timestamp, status, updated_at) VALUES ('item_stock', $1, 'idle', now()), ('gudang_stok:GD02', $1, 'idle', now())`, [new Date(Date.now() + 3_600_000).toISOString()]);
    for (const [i, [no, nama, cab, n]] of barang.entries()) await q(`INSERT INTO item (id, no, name, branch_id, suspended, quantity, unit1_name, unit2_name, ratio2, upc_no) VALUES ($1, $2, $3, $4, false, $5, 'PCS', 'KRT', 24, $6)`, [i + 1, no, nama, cab, n, no === "B" ? "8990000000017" : ""]);
    for (const [no, n, t] of [["A", 90, -1], ["A", 90, -40], ["F", 90, -2], ["D", 1, -3], ["C", 900, -1], ["B", 90, -2], ["G", 90, -2]] as const) await q(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ($1, 'DIVISI A', 1, 'C-1', $2, $3, $4, 1)`, [hari(t), no, n * 1000, n]);
    await q(`INSERT INTO sales_return (id, number, trans_date, customer_no, total_amount) VALUES (1, 'RJN/2612/ZZ001', $1, 'C-1', 9)`, [dmy(hari(-1))]); await q(`INSERT INTO retur_barang (retur_id, barang) VALUES (1, '[{"no":"A","dpp":5,"qty":3}]')`);
    Object.assign(process.env, { DATABASE_URL: w.toString(), NODE_ENV: "development", ACCURATE_SYNC_USER_ID: "uji-gudang", ACCURATE_TOKEN_ENCRYPTION_KEY: "kunci-uji-gudang" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, role: "staff", email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    await (await import("../accurate-session.ts")).upsertAccurateSession("uji-gudang", { accessToken: "t", sessionHost: ASAL, sessionId: "s", databaseId: "1" } as never);
    globalThis.fetch = (async (alamat: string | URL) => {
        const u = new URL(String(alamat)), jalur = u.pathname.split("/api/")[1], balas = (x: object) => new Response(JSON.stringify(x), { status: 200, headers: { "content-type": "application/json" } });
        if (u.pathname === "/orders/berjalan") return balas({ ok: true, orders: [] });
        assert.equal(u.origin, ASAL, "uji tidak boleh keluar");
        if (accurateMati) throw new TypeError("fetch failed");
        if (jalur === "item/get-stock.do") { const [r] = await q(u.searchParams.get("warehouseName") === "GD01" ? `SELECT quantity::float8 AS n FROM item WHERE no = $1` : `SELECT jumlah::float8 AS n FROM gudang_stok WHERE item_no = $1`, [u.searchParams.get("no")]); return balas(r?.n === null || !r ? { s: false, d: ["tidak terbaca"] } : { s: true, d: { availableStock: r.n } }); }
        if (/^(purchase-return|item-adjustment)\/list\.do$/.test(jalur)) { const d = [...dok].filter(([k, x]) => k === `${jalur.split("/")[0]}#${x.id}`).map(([, x]) => ({ id: x.id, number: x.number, transDate: x.transDate })); return balas({ s: true, d, sp: { pageCount: 1, rowCount: d.length } }); }
        if (jalur.endsWith("/list.do")) return balas({ s: true, d: [], sp: { pageCount: 0, rowCount: 0 } });
        const d = dok.get(`${jalur.split("/")[0]}#${u.searchParams.get("id") ?? u.searchParams.get("number")}`);
        return balas(d ? { s: true, d } : { s: false, d: ["Data tidak ditemukan"] });
    }) as typeof fetch;
    process.chdir(mkdtempSync(path.join(os.tmpdir(), "uji-gudang-")));
    rute = await import("../../app/api/gudang/route.ts"); foto = await import("../../app/api/gudang/foto/[file]/route.ts");
    [cermin, hitungMod, stokDb, sedia] = [await import("./cermin.ts"), await import("./hitung.ts"), await import("../stok/db.ts"), await import("./persediaan.ts")];
});
after(async () => { if (!PG_URL) return; globalThis.fetch = fetchAsli; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });

const RAK: Record<string, string> = {}, SUDAH = /sudah tersimpan sebelum Anda mengubahnya/;
test("izin: yang mencatat tidak melihat jumlah stok, dan tiap tindakan hanya untuk bagiannya", { skip }, async () => {
    await tolak(get("luar", "bagian=ringkas"), 403, /belum diberi izin gudang/);
    await tolak(post("luar", "rak"), 403, /belum diberi izin gudang/);
    await tolak(post("lihat", "letak"), 403, /petugas gudang/);
    await tolak(post("andi", "rak"), 403, /Kepala Gudang/);
    await tolak(post("kepala", "hitung_setuju"), 403, /Accounting/);
    await tolak(post("kepala", "constructor"), 400, /tidak dikenal/);
    await tolak(get("andi", "bagian=tanggal"), 403, /Jumlah stok/);
    await tolak(lapor("lihat", {}), 403, /petugas gudang/);
    const r = await ok(get("andi", "bagian=ringkas"));
    assert.deepEqual([r.gudang, r.hak], [["GD01"], { angka: false, catat: true, atur: false, setuju: false }]);
});

test("rak: beberapa sekaligus, ditutup hanya bila kosong, dan tidak bisa dipakai gudang lain", { skip }, async () => {
    await q(`INSERT INTO gudang_stok VALUES ('GD02', 'A', 48, now()), ('GD02', 'C', 5, now())`);
    assert.equal((await ok(post("kepala", "rak", { gudang: "GD01", zona: "depan", kode: "a1, a2 a3" }))).rak, 3);
    await ok(post("kepala", "rak", { gudang: "GD02", zona: "DEPAN", kode: "A1" }));
    await tolak(post("kepala", "rak", { gudang: "GD99", zona: "X", kode: "A1" }), 400, /tidak dikenal/);
    for (const g of ["GD01", "GD02"]) for (const r of (await ok(get("andi", `bagian=rak&gudang=${g}`))).rak) RAK[`${g}/${r.kode}`] = r.id;
    await ok(post("kepala", "rak_tutup", { id: RAK["GD01/A3"] }));
    await tolak(post("andi", "letak", { id: randomUUID(), gudang: "GD01", itemNo: "A", rakId: RAK["GD02/A1"] }), 400, /tidak ada di gudang ini/);
    await tolak(post("andi", "letak", { id: randomUUID(), gudang: "GD01", itemNo: "A", rakId: RAK["GD01/A3"] }), 400, /tidak ada di gudang ini/);
});

test("letak dan tanggal: tidak melebihi stok; sisanya turun mengikuti stok dan tidak naik lagi", { skip }, async () => {
    const catat = (b: object) => post("andi", "letak", { id: randomUUID(), gudang: "GD01", itemNo: "A", rakId: RAK["GD01/A1"], ...b });
    await ok(catat({})); await ok(catat({})); // letak yang sama hanya sekali
    assert.equal((await q(`SELECT 1 FROM gudang_isi`)).length, 1);
    await ok(catat({ jumlah: 100, kedaluwarsa: hari(30) })); await ok(catat({ jumlah: 100, kedaluwarsa: hari(400), batch: "x1" }));
    await tolak(catat({ jumlah: 41, kedaluwarsa: hari(400) }), 409, /melebihi stok/);
    await tolak(catat({ jumlah: 0 }), 400, /Isi jumlahnya/); await tolak(catat({ kedaluwarsa: hari(3) }), 400, /perlu jumlahnya/);
    await setStok("A", 150); await cermin.ikutiStok();
    assert.deepEqual((await lot("A")).map((l) => l.n), [50, 100], "yang tanggalnya paling dekat keluar lebih dulu");
    await setStok("A", 240); await cermin.ikutiStok();
    assert.deepEqual((await lot("A")).map((l) => l.n), [50, 100], "stok bertambah bukan berarti barang lama kembali");
    const isi = (await ok(get("lihat", "bagian=isi&cari=sabun"))).rows;
    assert.deepEqual(isi.map((r: Obj) => r.sisa), ["2 KRT 2 PCS", "4 KRT 4 PCS"]);
    assert.deepEqual((await ok(get("andi", "bagian=isi&cari=sabun"))).rows.map((r: Obj) => [r.sisa, r.n]), [[null, null], [null, null]]);
    const id = isi[0].id, pindah20 = { id, rakId: RAK["GD01/A2"], jumlah: 20, kirimId: randomUUID() };
    await tolak(post("andi", "pindah_rak", { ...pindah20, jumlah: 51, kirimId: randomUUID() }), 400, /melebihi/); await tolak(post("andi", "pindah_rak", { ...pindah20, kirimId: undefined }), 400, /tidak terbaca/);
    await ok(post("andi", "pindah_rak", pindah20)); await ok(post("andi", "pindah_rak", pindah20)); await tolak(post("andi", "pindah_rak", { ...pindah20, jumlah: 5 }), 409, SUDAH);
    assert.deepEqual((await lot("A")).map((l) => l.n), [30, 20, 100]);
    await tolak(post("kepala", "rak_tutup", { id: RAK["GD01/A2"] }), 409, /masih berisi/);
});

test("barang bermasalah: tidak bisa dipesan, diputus orang lain, dan ditutup oleh dokumen Accurate yang tepat", { skip }, async () => {
    const awal = await bisa("B"), id = randomUUID(), isi = { id, gudang: "GD01", itemNo: "B", jumlah: 10, sebab: "rusak" };
    assert.equal(awal, 100);
    const [x, y] = await Promise.all([lapor("andi", { ...isi, id: randomUUID(), jumlah: 60 }), lapor("budi", { ...isi, id: randomUUID(), jumlah: 60 })]);
    assert.deepEqual([x.kode, y.kode].sort(), [200, 409], "berbarengan: tidak boleh melewati stok");
    const [enam] = await q(`SELECT id FROM gudang_masalah WHERE jumlah = 60`);
    await ok(post("kepala", "masalah_putus", { id: enam.id, layak: true, catatan: "Hanya dus luarnya basah" }));
    assert.equal(await bisa("B"), 100, "layak = bisa dipesan lagi");
    assert.deepEqual((await lot("B")).map((l) => l.n), [60]);
    await ok(lapor("rangkap", isi)); await ok(lapor("rangkap", isi));
    assert.equal((await q(`SELECT 1 FROM gudang_masalah WHERE jumlah = 10`)).length, 1, "kirim ulang tidak menggandakan");
    await tolak(lapor("rangkap", { ...isi, jumlah: 9 }), 409, SUDAH);
    assert.equal(await bisa("B"), 90);
    const tahan = (await stokDb.rinciBarang("B", { semua: true } as never, true)) as unknown as { tahan: { id: number | null; alasan: string }[] };
    assert.deepEqual(tahan.tahan.map((t) => [t.id, t.alasan]), [[null, "Barang bermasalah di gudang: rusak"]]);
    await tolak(post("rangkap", "masalah_putus", { id, tujuan: "pindah" }), 403, /tidak boleh memutusnya/);
    await assert.rejects(q(`UPDATE gudang_masalah SET status = 'tidak_layak', tujuan = 'pindah', putus_id = lapor_id, putus_pada = now() WHERE id = $1`, [id]), /gudang_masalah_putus/);
    await ok(post("kepala", "masalah_putus", { id, tujuan: "pindah" }));
    assert.equal(await bisa("B"), 90, "tidak layak tetap ditahan sampai keluar di Accurate");
    // Jumlahnya berbeda: tidak ditutup otomatis; diisi orang, yang keluar baru sebagian memecah catatannya.
    await cermin.segarkanPindah(simpanDok("item-transfer", pindah(1, "IT.1", "GD01", "GD0BS", [["B", 7]])), false, creds);
    assert.equal((await ok(post("andi", "masalah_selesai", { id, dokumen: "it.1" }))).sisa, "3 PCS"); await setStok("B", 93);
    await tolak(post("andi", "masalah_selesai", { id, dokumen: "IT.1" }), 409, /sudah dipakai menutup catatan lain/);
    assert.deepEqual([await bisa("B"), await q(`SELECT jumlah::float8 AS n, status, dokumen FROM gudang_masalah WHERE item_no = 'B' AND tujuan = 'pindah' ORDER BY jumlah`)], [90, [{ n: 3, status: "tidak_layak", dokumen: null }, { n: 7, status: "selesai", dokumen: "IT.1" }]]);
    simpanDok("item-transfer", pindah(2, "IT.2", "GD01", "GD02", [["B", 10]]));
    await tolak(post("andi", "masalah_selesai", { id, dokumen: "IT.2" }), 409, /bukan pindah barang ke GD0BS/);
    await tolak(post("andi", "masalah_selesai", { id, dokumen: "IT.404" }), 404, /tidak ditemukan/);
    await setStok("B", 90);
    await cermin.segarkanPindah(simpanDok("item-transfer", pindah(3, "IT.3", "GD01", "GD0BS", [["B", 3]])), false, creds);
    assert.deepEqual(await q(`SELECT status, dokumen, selesai_nama FROM gudang_masalah WHERE id = $1`, [id]), [{ status: "selesai", dokumen: "IT.3", selesai_nama: "Otomatis" }]);
    assert.equal(await bisa("B"), 90);
    assert.equal((await ok(get("kepala", "bagian=masalah"))).rows.length, 0);
});

test("foto barang bermasalah hanya untuk yang punya izin gudang dan hanya yang terikat catatan", { skip }, async () => {
    const sharp = (await import("sharp")).default, gambar = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#777777" } }).jpeg().toBuffer(), id = randomUUID();
    await ok(lapor("andi", { id, gudang: "GD01", itemNo: "G", jumlah: 1, sebab: "lain", catatan: "Label lepas" }, new Blob([new Uint8Array(gambar)])));
    await tolak(lapor("andi", { id: randomUUID(), gudang: "GD01", itemNo: "G", jumlah: 1, sebab: "rusak" }, new Blob(["bukan foto"])), 400, /Foto tidak bisa dibaca/);
    const [m] = await q(`SELECT foto FROM gudang_masalah WHERE id = $1`, [id]), ambil = async (oleh: string, f: string) => { sebagai(oleh); return (await foto.GET(new Request("http://app.test/"), { params: Promise.resolve({ file: f }) })).status; };
    assert.deepEqual([await ambil("kepala", m.foto), await ambil("luar", m.foto), await ambil("kepala", `${randomUUID()}.jpg`), await ambil("kepala", "../x")], [200, 404, 404, 404]);
    await ok(post("kepala", "masalah_putus", { id, tujuan: "musnah" }));
});

const datang = (b: object[], x: object = {}) => ({ isi: { id: randomUUID(), gudang: "GD01", divisi: "DIVISI A", tanggal: HARI, suratJalan: "SJ-1", barang: b, ...x } });
test("barang datang: tanggal wajib menurut aturan, belum masuk stok sampai LPB-nya sama persis", { skip }, async () => {
    await ok(post("kepala", "aturan", { divisi: "DIVISI A", wajibTanggal: true, wajibBatch: false, ingatHari: 60, tumpukHari: 120 }));
    await tolak(post("andi", "datang", datang([{ itemNo: "E", baik: 24, masalah: 0 }])), 400, /KOPI CONTOH.*tanggal kedaluwarsa/);
    const k = datang([{ itemNo: "E", baik: 24, masalah: 2, sebab: "rusak", kedaluwarsa: hari(200), rakId: RAK["GD01/A1"] }]);
    const h = await ok(post("andi", "datang", k)); await ok(post("andi", "datang", k));
    await tolak(post("andi", "datang", { isi: { ...k.isi, suratJalan: "SJ-LAIN" } }), 409, SUDAH); await tolak(post("andi", "datang", { isi: { ...k.isi, barang: [...k.isi.barang, k.isi.barang[0]] } }), 409, SUDAH); await tolak(post("andi", "datang", { isi: { ...k.isi, barang: k.isi.barang.map((b: Obj, i: number) => (i ? b : { ...b, baik: Number(b.baik) + 1 })) } }), 409, SUDAH);
    assert.deepEqual([h.status, h.lpb, (await q(`SELECT 1 FROM gudang_datang`)).length], ["tunggu", null, 1]);
    assert.deepEqual(await lot("E"), [{ k: hari(200), n: 24 }]);
    await cermin.ikutiStok(); assert.equal((await lot("E"))[0].n, 24, "belum LPB: tidak dipotong mengikuti stok");
    assert.equal(await bisa("E"), 50, "yang rusak belum masuk stok, jadi belum mengurangi");
    await cermin.segarkanLpb(simpanDok("purchase-invoice", lpb(10, "LPB.10", [["E", 25]])), false, creds);
    assert.equal((await q(`SELECT status FROM gudang_datang`))[0].status, "tunggu", "berbeda satu: orang yang memilih");
    await setStok("E", 76);
    await cermin.segarkanLpb(simpanDok("purchase-invoice", lpb(11, "LPB.11", [["E", 26]])), false, creds);
    assert.deepEqual(await q(`SELECT status, lpb_no FROM gudang_datang`), [{ status: "cocok", lpb_no: "LPB.11" }]);
    assert.equal(await bisa("E"), 74);
    const r = await ok(get("lihat", `bagian=datang_rinci&id=${k.isi.id}`));
    assert.deepEqual([r.banding.map((b: Obj) => [b.datangTeks, b.lpbTeks, b.beda]), r.barang[0].masalah], [[["1 KRT 2 PCS", "1 KRT 2 PCS", false]], "2 PCS"]);
    assert.deepEqual((await ok(get("kepala", "bagian=datang"))).lpb, [], "LPB hari ini belum ditagih");
});

test("LPB yang berbeda dipilih orang lalu diselesaikan dengan penyebabnya; barang sementara tersambung sendiri", { skip }, async () => {
    const [s] = await q(`INSERT INTO barang_sementara (kode, nama, principal, kode_principal, satuan, dibuat_oleh, dibuat_nama) VALUES ('SEM-1', 'SABUN VARIAN BARU', 'P', 'K1', 'PCS', 'andi', 'ANDI') RETURNING id::int`);
    const k = datang([{ itemNo: "F", baik: 10, masalah: 0, kedaluwarsa: hari(300) }, { sementaraId: s.id, baik: 5, masalah: 0, kedaluwarsa: hari(300) }]);
    await ok(post("budi", "datang", k));
    await cermin.segarkanLpb(simpanDok("purchase-invoice", lpb(12, "LPB.12", [["F", 12], ["Z", 5]])), false, creds);
    const r = await ok(get("kepala", `bagian=datang_rinci&id=${k.isi.id}`));
    assert.deepEqual(r.kandidat.map((x: Obj) => [x.nomor, x.beda]), [["LPB.12", 3]]);
    await tolak(post("budi", "datang_lpb", { id: k.isi.id, lpbId: 12 }), 403, /Kepala Gudang/);
    await tolak(post("kepala", "datang_lpb", { id: k.isi.id, lpbId: 11 }), 409, /sudah dipakai/);
    assert.equal((await ok(post("kepala", "datang_lpb", { id: k.isi.id, lpbId: 12 }))).status, "beda");
    await q(`UPDATE barang_sementara SET status = 'final', item_no = 'Z', diputus_oleh = 'kepala' WHERE id = $1`, [s.id]);
    assert.equal(await cermin.ikutiSementara(), 1); assert.equal(await cermin.ikutiSementara(), 0);
    assert.deepEqual(await lot("Z"), [{ k: hari(300), n: 5 }]);
    await tolak(post("kepala", "datang_tuntas", { id: k.isi.id, penyebab: "gudang", catatan: "x" }), 400, /minimal 10/);
    await ok(post("kepala", "datang_tuntas", { id: k.isi.id, penyebab: "principal", catatan: "Kurang kirim dua, disusulkan" }));
    assert.equal((await ok(get("kepala", `bagian=datang_rinci&id=${k.isi.id}`))).d.penyebab, "principal");
});

const HITUNG = randomUUID();
const hitung = async (oleh: string, itemNo: string, n: number, x: object = {}) => { await ok(post(oleh, "hitung_mulai", { hitungId: HITUNG, itemNo })); return post(oleh, "hitung_simpan", { id: randomUUID(), hitungId: HITUNG, itemNo, disiapkan: 0, rincian: [{ rakId: RAK["GD01/A1"], jumlah: n, kedaluwarsa: hari(200) }], ...x }); };
const barisHitung = async (oleh: string, no: string) => (await ok(get(oleh, `bagian=hitung_rinci&id=${HITUNG}`))).rows.find((r: Obj) => r.itemNo === no);
test("hitung stok: orang kedua memastikan selisih, sebab dan persetujuan oleh orang berbeda, lalu nomor Accurate terpasang sendiri", { skip }, async () => {
    const buat = { id: HITUNG, gudang: "GD01", nama: "Rak A", barang: ["B", "C", "G", "H", "F"].map((itemNo) => ({ itemNo, dasar: "Uji" })) };
    await ok(post("kepala", "hitung_buat", buat)); await ok(post("kepala", "hitung_buat", buat));
    await tolak(post("kepala", "hitung_buat", { ...buat, barang: buat.barang.slice(1) }), 409, SUDAH);
    await tolak(post("kepala", "hitung_buat", { id: randomUUID(), gudang: "GD01", nama: "Lain", barang: [{ itemNo: "B" }] }), 409, /masih dihitung/);
    assert.equal((await ok(hitung("andi", "B", 90))).status, "cocok");
    const cocok = await barisHitung("andi", "B"); assert.equal(cocok.angka, null, "petugas tidak melihat angkanya");
    // C: stok 60, dihitung 55.
    assert.equal((await ok(hitung("andi", "C", 55))).status, "ulang");
    assert.deepEqual([(await barisHitung("budi", "C")).terakhir, (await barisHitung("kepala", "C")).angka], ["ANDI", null], "sebelum final tidak ada yang melihat angkanya");
    await tolak(post("andi", "hitung_mulai", { hitungId: HITUNG, itemNo: "C" }), 403, /orang lain/);
    assert.equal((await ok(hitung("budi", "C", 55))).status, "beda");
    const beda = await barisHitung("akun", "C"); assert.deepEqual([beda.angka.selisih, beda.angka.hitungan.length], ["Kurang 5 PCS", 2]);
    await tolak(post("andi", "hitung_sebab", { hitungId: HITUNG, itemNo: "C", sebab: "Salah ambil saat kirim" }), 403, /Kepala Gudang/);
    await ok(post("rangkap", "hitung_sebab", { hitungId: HITUNG, itemNo: "C", sebab: "Salah ambil saat kirim" }));
    await tolak(post("rangkap", "hitung_setuju", { hitungId: HITUNG, itemNo: ["C"], setuju: true }), 403, /sebabnya/);
    await tolak(post("kepala", "hitung_selesai", { id: HITUNG }), 409, /belum selesai/);
    await assert.rejects(q(`UPDATE gudang_hitung_barang SET status = 'disetujui', setuju_id = sebab_id WHERE hitung_id = $1 AND item_no = 'C'`, [HITUNG]), /gudang_hitung_barang_status/);
    await ok(post("akun", "hitung_setuju", { hitungId: HITUNG, itemNo: ["C"], setuju: true }));
    await tolak(post("akun", "hitung_dokumen", { hitungId: HITUNG, itemNo: ["C"], dokumen: "IA.404" }), 404, /tidak ditemukan/);
    simpanDok("item-adjustment", sesuai(20, "IA.20", [["C", -4]]));
    await tolak(post("akun", "hitung_dokumen", { hitungId: HITUNG, itemNo: ["C"], dokumen: "ia.20" }), 409, /tidak sama/);
    // Satu penyesuaian: selisih C dan pemusnahan G sekaligus.
    assert.match((await hitungMod.segarkanPenyesuaian(simpanDok("item-adjustment", sesuai(21, "IA.21", [["C", -5], ["G", -1]])), false, creds)).code, /^2 barang/);
    assert.deepEqual([(await barisHitung("akun", "C")).dokumen, (await q(`SELECT status, dokumen FROM gudang_masalah WHERE item_no = 'G'`))[0]], ["IA.21", { status: "selesai", dokumen: "IA.21" }]);
    assert.match((await hitungMod.segarkanPenyesuaian(21, false, creds)).code, /tidak ditunggu/);
});

test("transaksi di tengah hitungan bukan selisih, kirim ulang tidak menggandakan, dan stok yang tidak terbaca tidak ditebak", { skip }, async () => {
    await setStok("G", 29);
    await ok(post("andi", "hitung_mulai", { hitungId: HITUNG, itemNo: "G" }));
    await tolak(post("budi", "hitung_simpan", { id: randomUUID(), hitungId: HITUNG, itemNo: "G", rincian: [{ jumlah: 29 }] }), 409, /sedang dihitung ANDI/);
    await setStok("G", 25); // difaktur saat barangnya sudah telanjur dihitung
    const isi = { id: randomUUID(), hitungId: HITUNG, itemNo: "G", disiapkan: 0, rincian: [{ jumlah: 29, rakId: null }] }, [a, b] = await Promise.all([post("andi", "hitung_simpan", isi), post("andi", "hitung_simpan", isi)]);
    assert.deepEqual([a.kode, b.kode, a.status, b.status, (await q(`SELECT 1 FROM gudang_hitung_catat WHERE item_no = 'G'`)).length], [200, 200, "cocok", "cocok", 1]);
    await ok(post("andi", "hitung_simpan", isi)); await tolak(post("andi", "hitung_simpan", { ...isi, rincian: [{ jumlah: 30, rakId: null }] }), 409, SUDAH);
    await tolak(post("andi", "hitung_mulai", { hitungId: HITUNG, itemNo: "H" }), 503, /belum bisa dibaca/);
    accurateMati = true; // salinan stok dipakai bila Accurate tidak menjawab
    try { assert.equal((await ok(hitung("budi", "F", 9000))).status, "cocok"); } finally { accurateMati = false; }
    assert.equal((await ok(post("kepala", "hitung_selesai", { id: HITUNG }))).dilewati, 1);
    await tolak(post("kepala", "hitung_ulangi", { hitungId: HITUNG, itemNo: "B" }), 409, /sudah ditutup/);
});

test("pindah gudang dipantau sampai diterima di Accurate; jumlah yang berbeda wajib diterangkan", { skip }, async () => {
    await cermin.segarkanPindah(simpanDok("item-transfer", pindah(30, "IT.30", "GD01", "GD02", [["A", 24], ["C", 6]], "SENDING", hari(-5))), false, creds);
    const [p] = (await ok(get("andi", "bagian=pindah&gudang=GD02"))).rows.filter((x: Obj) => x.id === 30);
    assert.deepEqual([p.keadaan, p.hari, p.barang], ["jalan", 5, 2]);
    const terima = (c: number, x: object = {}) => post("andi", "pindah_terima", { id: randomUUID(), pindahId: 30, barang: [{ itemNo: "A", jumlah: 24 }, { itemNo: "C", jumlah: c }], ...x });
    await tolak(terima(5), 400, /Tulis keterangannya/);
    await tolak(post("andi", "pindah_terima", { id: randomUUID(), pindahId: 30, barang: [{ itemNo: "A", jumlah: 24 }] }), 409, /sudah berubah/);
    const idTerima = randomUUID(), kurang = { id: idTerima, catatan: "Satu bungkus tertinggal" };
    assert.equal((await ok(terima(5, kurang))).cocok, false); assert.equal((await ok(terima(5, kurang))).cocok, false); await tolak(terima(6, { id: idTerima }), 409, SUDAH);
    assert.equal((await ok(get("lihat", "bagian=pindah_rinci&id=30"))).p.keadaan, "beda");
    await ok(terima(6)); assert.equal((await ok(get("lihat", "bagian=pindah_rinci&id=30"))).p.keadaan, "sampai");
    // Dokumen penerimaan di Accurate membuat kirimannya dibaca ulang.
    simpanDok("item-transfer", pindah(30, "IT.30", "GD01", "GD02", [["A", 24], ["C", 6]], "FULL_RECEIVED", hari(-5)));
    await cermin.segarkanPindah(simpanDok("item-transfer", { id: 31, number: "IT.31", transDate: dmy(HARI), itemTransferType: "TRANSFER_IN", warehouse: { name: "GD02" }, referenceWarehouse: { name: "GD01" } }), false, creds);
    assert.equal((await ok(get("lihat", "bagian=pindah_rinci&id=30"))).p.keadaan, "selesai");
    await tolak(terima(6), 409, /sudah diterima/);
});

test("persediaan yang perlu dilihat, saran hitung, dan daftar kerja mengikuti izin", { skip }, async () => {
    await q(`INSERT INTO gudang_isi (gudang, item_no, kedaluwarsa, jumlah, sisa, masuk, sumber, oleh_id, oleh_nama, pada, rak_id) VALUES ('GD01', 'E', $1, 5, 5, $2, 'letak', 'andi', 'ANDI', now(), $3)`, [hari(-1), hari(-90), RAK["GD01/A1"]]);
    await sedia.siapkanLaku(true);
    const p = await ok(get("lihat", "bagian=tanggal")), m = Object.fromEntries(p.rows.map((r: Obj) => [r.itemNo, r.masalah]));
    assert.deepEqual([m.D, m.E, m.F, m.C], [["minus"], ["lewat"], ["tak_habis", "menumpuk"], undefined], JSON.stringify(m));
    assert.equal(p.jumlah.lewat, 1); assert.equal(p.rows[0].itemNo, "D");
    assert.ok(p.belumTanggal.some((b: Obj) => b.itemNo === "A") && !p.belumTanggal.some((b: Obj) => b.itemNo === "C"), "hanya divisi yang wajib bertanggal");
    const s = await ok(get("kepala", "bagian=saran&divisi=DIVISI%20A"));
    assert.deepEqual([s.rows[0].itemNo, s.rows[0].alasan[0]], ["D", "Stok di Accurate minus"]);
    await tolak(get("lihat", "bagian=saran"), 403, /Kepala Gudang/);
    const tugas = async (o: string) => (await ok(get(o, "bagian=ringkas"))).tugas.map((t: Obj) => [t.kunci, t.jumlah]);
    assert.deepEqual([await tugas("lihat"), await tugas("andi"), (await tugas("kepala")).find((t: [string, number]) => t[0] === "lewat")], [[], [], ["lewat", 1]], "petugas yang tidak boleh membuka bagiannya tidak diberi tugasnya");
    assert.equal((await ok(get("kepala", "jumlah=1"))).jumlah, (await tugas("kepala")).reduce((n: number, t: [string, number]) => n + t[1], 0));
});

test("barcode baru dipakai sesudah disahkan orang lain; barcode ganda terlihat; riwayat barang lengkap", { skip }, async () => {
    const cari = async (t: string) => (await ok(get("andi", `bagian=cari&cari=${t}`)));
    assert.deepEqual((await cari("8990000000017")).rows.map((r: Obj) => r.no), ["B"]);
    await tolak(post("andi", "barcode_usul", { barcode: "123", itemNo: "A", satuan: "PCS" }), 400, /8 sampai 14/);
    await tolak(post("andi", "barcode_usul", { barcode: "8990000000024", itemNo: "A", satuan: "BOX" }), 400, /satuan/);
    for (const b of ["8990000000024", "8990000000017"]) { await ok(post("rangkap", "barcode_usul", { barcode: b, itemNo: "A", satuan: "KRT" })); await ok(post("rangkap", "barcode_usul", { barcode: b, itemNo: "A", satuan: "KRT" })); }
    const { rows } = await ok(get("kepala", "bagian=barcode"));
    assert.deepEqual(rows.map((r: Obj) => [r.barcode, r.bentrok]), [["8990000000024", []], ["8990000000017", ["B"]]]);
    assert.equal((await cari("8990000000024")).rows.length, 0);
    await tolak(post("rangkap", "barcode_putus", { id: rows[0].id, sah: true }), 403, /tidak boleh mengesahkannya/);
    await ok(post("kepala", "barcode_putus", { id: rows[0].id, sah: true })); await ok(post("kepala", "barcode_putus", { id: rows[1].id, sah: false }));
    assert.deepEqual((await cari("8990000000024")).rows.map((r: Obj) => [r.no, r.satuan]), [["A", "KRT"]]);
    const r = await ok(get("lihat", "bagian=barang&no=C")), p = await ok(get("andi", "bagian=barang&no=C"));
    assert.deepEqual([r.stok, p.stok, p.bulan], [[{ gudang: "GD01", jumlah: "2 KRT 12 PCS" }, { gudang: "GD02", jumlah: "5 PCS" }], null, []]);
    assert.deepEqual([r.kejadian.map((x: Obj) => x.jenis), p.kejadian.find((x: Obj) => x.jenis === "Hitung stok").teks], [["Hitung stok", "Hitung stok", "Pindah gudang"], "Rak A di GD01"]);
    assert.ok((await ok(get("lihat", "bagian=barang&no=A"))).kejadian.some((x: Obj) => x.jenis === "Retur toko" && x.teks === "3 PCS, RJN/2612/ZZ001"));
    await tolak(get("lihat", "bagian=barang&no=TIDAKADA"), 404, /tidak ditemukan/);
});

const masalah = (no: string) => q(`SELECT jumlah::float8 AS n, status, dokumen FROM gudang_masalah WHERE item_no = $1 ORDER BY jumlah, lapor_pada`, [no]);
const status = async (id: string) => (await q(`SELECT status, lpb_no FROM gudang_datang WHERE id = $1`, [id]))[0];
const putus = (m: string, tujuan: string) => ok(post("kepala", "masalah_putus", { id: m, tujuan }));
test("yang menjadi stok hanya sebanyak di LPB, dan ikut berubah saat LPB-nya diubah atau dihapus di Accurate", { skip }, async () => {
    const k = datang([{ itemNo: "K1", baik: 8, masalah: 2, sebab: "rusak", kedaluwarsa: hari(200) }]), kirim = (id: number, n: number) => cermin.segarkanLpb(simpanDok("purchase-invoice", lpb(id, `LPB.${id}`, [["K1", n]])), false, creds);
    const [x, y] = await Promise.all([post("andi", "datang", k), post("andi", "datang", k)]);
    assert.deepEqual([x.kode, y.kode, (await q(`SELECT 1 FROM gudang_datang WHERE id = $1`, [k.isi.id])).length], [200, 200, 1], "kiriman yang sama berbarengan = satu catatan");
    await kirim(50, 8); await setStok("K1", 8);
    assert.equal((await ok(post("kepala", "datang_lpb", { id: k.isi.id, lpbId: 50 }))).status, "beda");
    assert.deepEqual([await lot("K1"), await masalah("K1"), await bisa("K1")], [[{ k: hari(200), n: 8 }], [{ n: 2, status: "menunggu", dokumen: null }], 8], "dua yang rusak tidak ada di LPB, jadi tidak mengurangi yang bisa dipesan");
    await kirim(50, 10); await setStok("K1", 10);
    assert.deepEqual([(await status(k.isi.id)).status, await bisa("K1")], ["cocok", 8], "LPB dibetulkan menjadi 10");
    await setStok("K1", 6); await cermin.ikutiStok("GD01", "K1"); // empat terjual
    assert.deepEqual([await lot("K1"), await bisa("K1")], [[{ k: hari(200), n: 6 }], 4]);
    await kirim(50, 5); await setStok("K1", 1); await cermin.ikutiStok("GD01", "K1");
    assert.deepEqual([await status(k.isi.id), await lot("K1"), await bisa("K1")], [{ status: "beda", lpb_no: "LPB.50" }, [{ k: hari(200), n: 6 }], 1], "isi rak tidak berubah karena LPB-nya berubah");
    await cermin.segarkanLpb(50, true, creds); await setStok("K1", -4); await cermin.ikutiStok("GD01", "K1");
    assert.deepEqual([await status(k.isi.id), await lot("K1")], [{ status: "tunggu", lpb_no: null }, [{ k: hari(200), n: 6 }]], "stoknya berkurang karena LPB dihapus, bukan karena barangnya keluar");
    await kirim(50, 10); await setStok("K1", 6); await cermin.segarkanLpb(50, false, creds); // dibaca ulang tanpa perubahan
    assert.deepEqual(await status(k.isi.id), { status: "cocok", lpb_no: "LPB.50" });
    await cermin.segarkanLpb(50, true, creds); await setStok("K1", -4);
    assert.equal((await q(`SELECT count(*)::int AS n FROM kontrol_audit_log WHERE entity_id = $1 AND action = 'lpb_berubah'`, [k.isi.id]))[0].n, 4);
    await kirim(51, 10); await setStok("K1", 6);
    assert.deepEqual([await status(k.isi.id), await bisa("K1")], [{ status: "cocok", lpb_no: "LPB.51" }, 4], "LPB penggantinya terpasang sendiri");
    await cermin.ikutiStok("GD01", "K1");
    assert.equal((await lot("K1")).reduce((t, l) => t + l.n, 0), 6);
});

test("barang datang tanpa LPB tidak pernah menjadi stok; yang bermasalah ditutup tanpa dokumen Accurate", { skip }, async () => {
    const k = datang([{ itemNo: "K2", baik: 6, masalah: 0, kedaluwarsa: hari(150) }]);
    await ok(post("andi", "datang", k));
    await tolak(lapor("andi", { id: randomUUID(), gudang: "GD01", itemNo: "K2", jumlah: 7, sebab: "rusak" }), 409, /melebihi stok/);
    const id = randomUUID(), isi = { id, gudang: "GD01", itemNo: "K2", jumlah: 2, sebab: "rusak" };
    await ok(lapor("andi", isi)); await ok(lapor("andi", isi));
    assert.deepEqual([(await lot("K2")).map((l) => l.n), await masalah("K2"), await bisa("K2")], [[4], [{ n: 2, status: "menunggu", dokumen: null }], 0], "dilaporkan sebelum LPB: stok yang bisa dipesan tidak menjadi minus");
    await putus(id, "kembali");
    await tolak(post("andi", "masalah_selesai", { id }), 409, /LPB barang datang ini belum ada/);
    await ok(post("kepala", "datang_tuntas", { id: k.isi.id, penyebab: "principal", catatan: "Salah kirim, dibawa pulang lagi" }));
    assert.deepEqual([await lot("K2"), (await q(`SELECT lepas, tutup, sisa::float8 AS n FROM gudang_isi WHERE item_no = 'K2'`))], [[], [{ lepas: true, tutup: true, n: 4 }]]);
    await ok(post("andi", "masalah_selesai", { id }));
    assert.equal((await masalah("K2"))[0].dokumen, "Tidak masuk stok Accurate");
    const lengkap = datang([{ itemNo: "K2", baik: 3, masalah: 0, kedaluwarsa: hari(160) }]), satu = randomUUID();
    await ok(post("andi", "datang", lengkap)); await ok(lapor("andi", { ...isi, id: satu, jumlah: 3, kedaluwarsa: hari(160) }));
    assert.deepEqual(await lot("K2"), []);
    await cermin.segarkanLpb(simpanDok("purchase-invoice", lpb(52, "LPB.52", [["K2", 3]])), false, creds); await setStok("K2", 3);
    assert.deepEqual([(await status(lengkap.isi.id)).status, await lot("K2"), await bisa("K2")], ["cocok", [], 0], "sesudah ada di LPB, yang rusak ditahan dari stok");
});

test("catatan tanggal yang baru tidak dipotong sebelum stoknya dibaca ulang, dan barang bermasalah tidak dikurangkan dua kali", { skip }, async () => {
    const terbaca = (t: number) => q(`UPDATE sync_state SET last_sync_timestamp = $1 WHERE module = 'item_stock'`, [new Date(Date.now() + t).toISOString()]);
    await ok(post("andi", "letak", { id: randomUUID(), gudang: "GD01", itemNo: "K3", rakId: RAK["GD01/A1"], jumlah: 20, kedaluwarsa: hari(90) }));
    await terbaca(-3_600_000);
    const k = datang([{ itemNo: "K3", baik: 10, masalah: 0, kedaluwarsa: hari(400) }]);
    await ok(post("andi", "datang", k)); await cermin.segarkanLpb(simpanDok("purchase-invoice", lpb(53, "LPB.53", [["K3", 10]])), false, creds); await cermin.ikutiStok("GD01", "K3");
    assert.deepEqual((await lot("K3")).map((l) => l.n), [20, 10], "salinan stok masih 20: tidak ada yang dihapus");
    await setStok("K3", 27); await terbaca(3_600_000); await cermin.ikutiStok("GD01", "K3");
    assert.deepEqual((await lot("K3")).map((l) => l.n), [17, 10]);
    // Barang bermasalah tanpa tanggal: dokumennya sudah dibuat, catatannya belum tertutup karena jumlahnya berbeda.
    const id = randomUUID(); await ok(lapor("andi", { id, gudang: "GD01", itemNo: "K3", jumlah: 5, sebab: "rusak" })); await cermin.ikutiStok("GD01", "K3");
    await putus(id, "pindah"); await setStok("K3", 21); await cermin.ikutiStok("GD01", "K3");
    assert.deepEqual((await lot("K3")).map((l) => l.n), [11, 10], "mengikuti stok 21, bukan 16");
});

test("barang yang keluar ditutup sendiri oleh dokumennya; dokumen lama atau yang menambah stok ditolak", { skip }, async () => {
    const buat = async (n: number, tujuan: string) => { const id = randomUUID(); await ok(lapor("andi", { id, gudang: "GD01", itemNo: "K4", jumlah: n, sebab: "rusak" })); await putus(id, tujuan); return id; }, keadaan = async (id: string) => (await q(`SELECT status, dokumen FROM gudang_masalah WHERE id = $1`, [id]))[0];
    const a = await buat(5, "kembali"), b = await buat(3, "kembali"), c = await buat(4, "musnah");
    await cermin.segarkanReturBeli(simpanDok("purchase-return", returBeli(60, "RP.60", [["K4", 5]], hari(-3))), false, creds);
    assert.equal((await keadaan(a)).status, "tidak_layak", "dokumen sebelum laporannya bukan buktinya");
    await cermin.segarkanReturBeli(simpanDok("purchase-return", returBeli(61, "RP.61", [["K4", 5]])), false, creds);
    assert.deepEqual([await keadaan(a), (await keadaan(b)).status], [{ status: "selesai", dokumen: "RP.61" }, "tidak_layak"], "satu dari dua catatan yang jumlahnya sama");
    simpanDok("item-adjustment", sesuai(62, "IA.62", [["K4", 4]])); simpanDok("item-adjustment", sesuai(63, "IA.63", [["K4", -4]], hari(-40)));
    await tolak(post("andi", "masalah_selesai", { id: c, dokumen: "IA.62" }), 409, /tidak keluar dari GD01/); await tolak(post("andi", "masalah_selesai", { id: c, dokumen: "IA.63" }), 409, /jauh lebih lama/);
    // Kiriman webhook tidak sampai: jadwal yang menemukannya.
    simpanDok("item-adjustment", sesuai(64, "IA.64", [["K4", -4]])); simpanDok("purchase-return", returBeli(65, "RP.65", [["K4", 3]]));
    assert.equal((await hitungMod.cocokkanDokumen(creds)).gagal, 0);
    assert.deepEqual([await keadaan(b), await keadaan(c)], [{ status: "selesai", dokumen: "RP.65" }, { status: "selesai", dokumen: "IA.64" }]);
});

test("hitung ulang dimulai dari awal: selisihnya dipastikan dua orang lagi, dan hitungan yang ditutup tidak bisa dibuka", { skip }, async () => {
    const h = randomUUID(), isi = async (oleh: string, n: number) => { await ok(post(oleh, "hitung_mulai", { hitungId: h, itemNo: "K5" })); return (await ok(post(oleh, "hitung_simpan", { id: randomUUID(), hitungId: h, itemNo: "K5", disiapkan: 0, rincian: [{ jumlah: n }] }))).status; };
    await ok(post("kepala", "hitung_buat", { id: h, gudang: "GD01", nama: "Ulang", barang: [{ itemNo: "K5", dasar: "Stok di Accurate minus" }, { itemNo: "K6", dasar: "Uji" }] }));
    const dasar = async (oleh: string) => (await ok(get(oleh, `bagian=hitung_rinci&id=${h}`))).rows.find((r: Obj) => r.itemNo === "K5").dasar;
    assert.deepEqual([await dasar("andi"), await dasar("kepala")], ["", "Stok di Accurate minus"]);
    assert.deepEqual([await isi("andi", 55), await isi("budi", 55)], ["ulang", "beda"]);
    await ok(post("kepala", "hitung_ulangi", { hitungId: h, itemNo: "K5" }));
    assert.deepEqual([await isi("cici", 54), await isi("andi", 55), await isi("budi", 55)], ["ulang", "ulang", "beda"]);
    await ok(post("kepala", "hitung_sebab", { hitungId: h, itemNo: "K5", sebab: "Lima bungkus dipakai contoh" })); await ok(post("akun", "hitung_setuju", { hitungId: h, itemNo: ["K5"], setuju: true }));
    simpanDok("item-adjustment", sesuai(66, "IA.66", [["K5", -5]], hari(-2))); await hitungMod.cocokkanDokumen(creds);
    assert.equal((await q(`SELECT status FROM gudang_hitung_barang WHERE hitung_id = $1 AND item_no = 'K5'`, [h]))[0].status, "disetujui", "penyesuaian sebelum hitungannya bukan untuk selisih ini");
    simpanDok("item-adjustment", sesuai(67, "IA.67", [["K5", -5]])); await hitungMod.cocokkanDokumen(creds);
    assert.deepEqual((await q(`SELECT status, dokumen FROM gudang_hitung_barang WHERE hitung_id = $1 AND item_no = 'K5'`, [h]))[0], { status: "tercatat", dokumen: "IA.67" });
    await ok(post("andi", "hitung_mulai", { hitungId: h, itemNo: "K6" })); await ok(post("andi", "hitung_simpan", { id: randomUUID(), hitungId: h, itemNo: "K6", rincian: [{ jumlah: 40 }] }));
    const [u, s] = await Promise.all([post("kepala", "hitung_ulangi", { hitungId: h, itemNo: "K6" }), post("kepala", "hitung_selesai", { id: h })]);
    assert.equal(s.kode, 200); assert.ok([200, 409].includes(u.kode));
    assert.equal((await q(`SELECT 1 FROM gudang_hitung_barang WHERE hitung_id = $1 AND status IN ('belum', 'ulang')`, [h])).length, 0, "tidak ada yang tertinggal di hitungan yang sudah ditutup");
});

test("stok tidak bisa ditebak dari penolakan, kirim ulang letak tidak menggandakan, dan rak yang masih dipakai tidak bisa ditutup", { skip }, async () => {
    const letak = (oleh: string, jumlah: number, x: object = {}) => post(oleh, "letak", { id: randomUUID(), gudang: "GD01", itemNo: "K6", rakId: RAK["GD01/A2"], jumlah, ...x }), sekali = { id: randomUUID() };
    await ok(post("kepala", "rak", { gudang: "GD01", zona: "BELAKANG", kode: "B1" })); const b1 = (await ok(get("andi", "bagian=rak&gudang=GD01"))).rak.find((r: Obj) => r.kode === "B1").id;
    await q(`UPDATE gudang_isi SET tutup = true WHERE item_no = 'K6'`);
    await ok(letak("cici", 5, sekali)); await ok(letak("cici", 5, sekali)); await tolak(letak("cici", 6, sekali), 409, SUDAH); await tolak(letak("cici", 5, { id: undefined }), 400, /tidak terbaca/);
    assert.deepEqual((await lot("K6")).map((l) => l.n), [5]);
    for (const n of [900, 800, 700]) await tolak(letak("cici", n), 409, /melebihi stok/);
    await tolak(letak("cici", 1), 409, /3 kali ditolak/); await tolak(lapor("cici", { id: randomUUID(), gudang: "GD01", itemNo: "K6", jumlah: 1, sebab: "rusak" }), 409, /3 kali ditolak/);
    await ok(letak("budi", 1)); for (const n of [900, 800, 700, 600]) await tolak(letak("kepala", n), 409, /melebihi stok/);
    const id = randomUUID(); await ok(lapor("andi", { id, gudang: "GD01", itemNo: "K6", jumlah: 1, sebab: "rusak", rakId: b1 }));
    await tolak(post("kepala", "rak_tutup", { id: b1 }), 409, /barang bermasalah/);
    await tolak(post("kepala", "masalah_putus", { id: 5, layak: true, catatan: "Bagus" }), 400, /tidak dikenal/); await tolak(post("kepala", "rak_tutup", { id: {} }), 400, /tidak dikenal/); await tolak(post("kepala", "hitung_selesai"), 400, /tidak dikenal/);
    await q(`UPDATE gudang_rak SET aktif = false WHERE id = $1`, [b1]);
    await ok(post("kepala", "masalah_putus", { id, layak: true, catatan: "Hanya debu" }));
    assert.equal((await q(`SELECT rak_id FROM gudang_isi WHERE item_no = 'K6' AND sumber = 'periksa'`))[0].rak_id, null);
});

const terima = async (no: string, baik: number, rusak = 0, x: object = {}) => { const k = datang([{ itemNo: no, baik, masalah: rusak, ...(rusak && { sebab: "rusak" }), kedaluwarsa: hari(200), ...x }]); await ok(post("andi", "datang", k)); return k.isi.id as string; };
const lpbBarang = (id: number, no: string, n: number | null) => (n === null ? cermin.segarkanLpb(id, true, creds) : cermin.segarkanLpb(simpanDok("purchase-invoice", lpb(id, `LPB.${id}`, [[no, n]])), false, creds));
const tuntas = (id: string, penyebab = "pembelian") => ok(post("kepala", "datang_tuntas", { id, penyebab, catatan: "Sudah dicek bersama supir" }));
const rusakkan = async (no: string, jumlah: number, x: object = {}) => { const id = randomUUID(); await ok(lapor("andi", { id, gudang: "GD01", itemNo: no, jumlah, sebab: "rusak", ...x })); return id; };
/** Barang layak jual yang seharusnya terhitung di gudang. */
const layak = async (no: string) => { const [i] = await q(`SELECT quantity::float8 AS n FROM item WHERE no = $1`, [no]); return i.n + await (await import("./db.ts")).koreksiStok("GD01", no); };

test("barang bermasalah dan LPB yang dihapus, diganti, atau menyusul: yang bisa dipesan selalu dari barang yang ada", { skip }, async () => {
    // LPB dihapus sesudah sebagian dilaporkan rusak.
    const a = await terima("L1", 10); await lpbBarang(70, "L1", 10); await setStok("L1", 10);
    await rusakkan("L1", 4, { kedaluwarsa: hari(200) });
    assert.deepEqual([await bisa("L1"), await layak("L1")], [6, 6]);
    await lpbBarang(70, "L1", null); await setStok("L1", 0);
    assert.deepEqual([(await status(a)).status, await bisa("L1"), await layak("L1"), (await lot("L1")).map((l) => l.n)], ["tunggu", 0, 6, [6]]);
    // Barang lama 20, datang 10 tanpa LPB, dilaporkan rusak 4 tanpa menyebut tanggalnya: barang baiknya masih lebih banyak dari stok.
    await setStok("L2", 20); await terima("L2", 10); await rusakkan("L2", 4);
    assert.deepEqual([await bisa("L2"), await layak("L2")], [20, 26]);
    await tolak(lapor("andi", { id: randomUUID(), gudang: "GD01", itemNo: "L2", jumlah: 27, sebab: "rusak" }), 409, /melebihi stok/);
    await rusakkan("L2", 12); assert.deepEqual([await bisa("L2"), await layak("L2")], [14, 14]);
    // LPB-nya dibuat untuk 9 dan belum dipasangkan orang: sembilan itu sudah ada di stok, jadi tidak dihitung dua kali.
    await terima("L8", 10, 0); await rusakkan("L8", 4); await lpbBarang(75, "L8", 9); await setStok("L8", 9);
    assert.deepEqual([await bisa("L8"), await layak("L8")], [6, 6]);
    // LPB-nya sudah dibuat kemarin untuk 8, barangnya baru dicatat hari ini; empat yang rusak dari stok lama.
    await setStok("M1", 20); await cermin.segarkanLpb(simpanDok("purchase-invoice", lpb(76, "LPB.76", [["M1", 8]], "GD01", hari(-1))), false, creds); await setStok("M1", 28);
    await terima("M1", 10); await rusakkan("M1", 4); assert.deepEqual([await bisa("M1"), await layak("M1")], [26, 26]);
    // LPB menyusul 20 hari kemudian: tetap terpasang sendiri, juga bila catatannya sudah ditutup; selama belum terpasang yang rusak tetap ditahan.
    const lambat = async (no: string, id: number, sebab?: string) => { await setStok(no, 50); const d = datang([{ itemNo: no, baik: 10, masalah: 2, sebab: "rusak", kedaluwarsa: hari(200) }]); await ok(post("andi", "datang", { isi: { ...d.isi, tanggal: hari(-20) } })); if (sebab) await tuntas(d.isi.id, sebab); await lpbBarang(id, no, 12); await setStok(no, 62); return [await status(d.isi.id), await bisa(no), await layak(no)]; };
    assert.deepEqual(await lambat("M2", 77), [{ status: "cocok", lpb_no: "LPB.77" }, 60, 60]); assert.deepEqual(await lambat("M3", 78, "pembelian"), [{ status: "cocok", lpb_no: "LPB.78" }, 60, 60]);
    assert.deepEqual(await lambat("M4", 79, "gudang"), [{ status: "tuntas", lpb_no: null }, 60, 60]);
    // Selama LPB itu belum dipasangkan, yang rusak tidak boleh ditutup tanpa dokumen, dan barangnya belum bisa dihitung.
    const catatan = async (no: string) => (await ok(get("kepala", "bagian=masalah"))).rows.find((r: Obj) => r.itemNo === no), pulang = async (no: string) => { const m = await catatan(no); await ok(post("kepala", "masalah_putus", { id: m.id, layak: false, tujuan: "kembali" })); return m.id as string; };
    const m4 = await pulang("M4"), r4 = await catatan("M4"); assert.deepEqual([r4.tanpaDokumen, r4.lpbLepas], ["", "LPB.79"]);
    await tolak(post("andi", "masalah_selesai", { id: m4 }), 400, /mungkin sudah masuk stok lewat LPB\.79/); assert.equal(await bisa("M4"), 60);
    // Satu kiriman dengan dua LPB: yang di LPB kedua sudah ada di stok, sebelum dan sesudah LPB pertama dipasangkan.
    await setStok("M5", 0); const e = await terima("M5", 8, 2); await lpbBarang(80, "M5", 8); await lpbBarang(81, "M5", 2); await setStok("M5", 10); assert.deepEqual([await bisa("M5"), await layak("M5")], [8, 8]);
    await ok(post("kepala", "datang_lpb", { id: e, lpbId: 80 })); assert.deepEqual([await bisa("M5"), await layak("M5")], [8, 8]);
    await tolak(post("andi", "masalah_selesai", { id: await pulang("M5") }), 400, /LPB\.81/);
    const h = randomUUID(); await ok(post("kepala", "hitung_buat", { id: h, gudang: "GD01", nama: "Uji LPB", barang: [{ itemNo: "M5" }] })); await tolak(post("andi", "hitung_mulai", { hitungId: h, itemNo: "M5" }), 409, /belum cocok dengan LPB/);
    // Kiriman yang seluruhnya ditolak lalu ditutup tidak mengambil LPB kiriman penggantinya, kecuali dipasangkan orang; layar yang sudah lama ditolak.
    await setStok("M6", 0); const f = await terima("M6", 0, 10); await tuntas(f); await ok(post("andi", "masalah_selesai", { id: await pulang("M6") }));
    await lpbBarang(82, "M6", 10); await setStok("M6", 10); assert.deepEqual([await status(f), await bisa("M6")], [{ status: "tuntas", lpb_no: null }, 10]);
    await tolak(post("kepala", "datang_lpb", { id: f, lpbId: 82, dilihat: "tunggu" }), 409, /sudah berubah/); assert.equal((await ok(post("kepala", "datang_lpb", { id: f, lpbId: 82 }))).status, "cocok"); assert.equal(await bisa("M6"), 0);
    // Ditutup sebelum LPB-nya dibuat, lalu LPB-nya menyusul: yang rusak ada di stok, jadi ditahan.
    await setStok("L3", 50); const c = await terima("L3", 10, 2); await tuntas(c);
    assert.deepEqual([await bisa("L3"), await layak("L3"), await lot("L3")], [50, 50, []]);
    await lpbBarang(71, "L3", 12); await setStok("L3", 62);
    assert.deepEqual([await status(c), await bisa("L3"), await layak("L3"), (await lot("L3")).map((l) => l.n)], [{ status: "cocok", lpb_no: "LPB.71" }, 60, 60, [10]]);
});

test("barang datang yang diselesaikan: yang tidak di LPB dilepas, kembali bila LPB dibetulkan, dan tidak menghidupkan catatan yang sudah dihitung", { skip }, async () => {
    const a = await terima("L4", 10, 3); await lpbBarang(72, "L4", 6); await setStok("L4", 6); await ok(post("kepala", "datang_lpb", { id: a, lpbId: 72 }));
    const [m] = await q(`SELECT id FROM gudang_masalah WHERE item_no = 'L4'`); await putus(m.id, "kembali");
    await tuntas(a, "principal");
    assert.deepEqual([(await lot("L4")).map((l) => l.n), await bisa("L4"), await layak("L4")], [[6], 6, 6], "13 datang, 6 di LPB, 3 rusak masih ada, 4 dibawa pulang");
    // Kerusakan yang ditemukan sesudah diselesaikan pasti dari barang yang ada di stok.
    const n = await rusakkan("L4", 2, { kedaluwarsa: hari(200) }); assert.deepEqual([(await lot("L4")).map((l) => l.n), await bisa("L4")], [[4], 4]); await putus(n, "kembali");
    await tolak(post("andi", "masalah_selesai", { id: n }), 400, /Isi nomor/);
    assert.deepEqual((await ok(get("kepala", "bagian=masalah"))).rows.filter((r: Obj) => r.itemNo === "L4").map((r: Obj) => [r.teks, r.tanpaDokumen, r.sebagian, r.tungguLpb]), [["3 PCS", "3 PCS", false, false], ["2 PCS", "", false, false]]);
    assert.equal((await ok(post("andi", "masalah_selesai", { id: m.id }))).sisa, ""); assert.equal(await bisa("L4"), 4);
    // LPB dibetulkan menjadi 13: yang ditutup tanpa dokumen ternyata masuk stok, jadi dibuka lagi.
    await lpbBarang(72, "L4", 13); await setStok("L4", 13);
    assert.deepEqual([(await status(a)).status, await bisa("L4"), (await lot("L4")).reduce((t, l) => t + l.n, 0), (await masalah("L4")).map((x) => [x.n, x.status])], ["tuntas", 8, 8, [[2, "tidak_layak"], [3, "tidak_layak"]]]);
    // Sudah dihitung ulang: LPB yang dihapus atau diturunkan tidak mengembalikan catatan lama, dan hasil hitungannya tidak dibuang.
    const b = await terima("L5", 10); await lpbBarang(73, "L5", 10); await setStok("L5", 10); await ok(post("andi", "letak", { id: randomUUID(), gudang: "GD01", itemNo: "L5", rakId: RAK["GD01/A2"] }));
    const h = randomUUID(); await ok(post("kepala", "hitung_buat", { id: h, gudang: "GD01", nama: "LPB", barang: [{ itemNo: "L5", dasar: "Uji" }] })); await ok(post("andi", "hitung_mulai", { hitungId: h, itemNo: "L5" }));
    assert.equal((await ok(post("andi", "hitung_simpan", { id: randomUUID(), hitungId: h, itemNo: "L5", rincian: [{ rakId: RAK["GD01/A2"], jumlah: 7, kedaluwarsa: hari(100) }, { rakId: RAK["GD01/A2"], jumlah: 3, kedaluwarsa: hari(200) }] }))).status, "cocok");
    const hasil = [{ k: hari(100), n: 7 }, { k: hari(200), n: 3 }];
    await lpbBarang(73, "L5", null); await setStok("L5", 0); await cermin.ikutiStok("GD01", "L5"); assert.deepEqual([await lot("L5"), await layak("L5")], [hasil, 10]);
    await lpbBarang(73, "L5", 6); await setStok("L5", 6); await ok(post("kepala", "datang_lpb", { id: b, lpbId: 73 })); await cermin.ikutiStok("GD01", "L5"); assert.deepEqual([await lot("L5"), await layak("L5")], [hasil, 10]);
});

test("barang tidak layak keluar bertahap atau hanya sebagian yang di LPB, dan keputusannya bisa diganti selama belum keluar", { skip }, async () => {
    await setStok("L6", 30); const id = await rusakkan("L6", 10); await tolak(post("kepala", "masalah_putus", { id, tujuan: "kembali", ubah: true }), 409, /belum diputus/); await putus(id, "kembali");
    await tolak(post("kepala", "masalah_putus", { id, tujuan: "musnah" }), 409, /Sudah diputus KEPALA/); await ok(post("kepala", "masalah_putus", { id, tujuan: "musnah", ubah: true })); await ok(post("kepala", "masalah_putus", { id, tujuan: "kembali", ubah: true }));
    simpanDok("purchase-return", returBeli(80, "RP.80", [["L6", 7]])); simpanDok("purchase-return", returBeli(81, "RP.81", [["L6", 2]]));
    assert.equal((await ok(post("andi", "masalah_selesai", { id, dokumen: "RP.80" }))).sisa, "3 PCS"); assert.equal((await ok(post("andi", "masalah_selesai", { id, dokumen: "RP.81" }))).sisa, "1 PCS");
    await setStok("L6", 21); assert.equal(await bisa("L6"), 20);
    await ok(post("kepala", "masalah_putus", { id, layak: true, ubah: true, catatan: "Principal menolak, ternyata masih baik" })); assert.equal(await bisa("L6"), 21);
    await tolak(post("kepala", "masalah_putus", { id, tujuan: "musnah", ubah: true }), 409, /Sudah diputus/);
    // Rusak 5, yang tidak tertulis di LPB hanya 2: dua ditutup tanpa dokumen, tiga perlu dokumen.
    const d = await terima("L7", 6, 5); await lpbBarang(74, "L7", 9); await setStok("L7", 9); await ok(post("kepala", "datang_lpb", { id: d, lpbId: 74 }));
    const [m] = await q(`SELECT id FROM gudang_masalah WHERE item_no = 'L7'`); await putus(m.id, "kembali"); assert.equal(await bisa("L7"), 6);
    // Layar yang sudah lama tidak menimpa: LPB atau keputusannya berubah sesudah daftar dimuat.
    const lama = await dilihat(m.id); await lpbBarang(74, "L7", 10); await tolak(post("andi", "masalah_selesai", { id: m.id, dilihat: lama }), 409, /sudah berubah sejak daftarnya dimuat/); await lpbBarang(74, "L7", 9);
    await ok(post("kepala", "masalah_putus", { id: m.id, tujuan: "musnah", ubah: true })); await tolak(post("kepala", "masalah_putus", { id: m.id, tujuan: "pindah", ubah: true, dilihat: lama }), 409, /sudah berubah sejak/); await ok(post("kepala", "masalah_putus", { id: m.id, tujuan: "kembali", ubah: true }));
    assert.equal((await ok(post("andi", "masalah_selesai", { id: m.id }))).sisa, "3 PCS"); assert.equal(await bisa("L7"), 6);
    await tolak(post("andi", "masalah_selesai", { id: m.id }), 400, /Isi nomor/);
    simpanDok("purchase-return", returBeli(82, "RP.82", [["L7", 3]])); await ok(post("andi", "masalah_selesai", { id: m.id, dokumen: "RP.82" })); await setStok("L7", 6); assert.equal(await bisa("L7"), 6);
    await tolak(post("kepala", "masalah_putus", { id: m.id, tujuan: "musnah", ubah: true }), 409, /sudah selesai dikeluarkan/);
});

test("satu gudang yang gagal dibaca malam hari tidak membuang catatannya", { skip }, async () => {
    await q(`INSERT INTO gudang_stok VALUES ('GD03', 'L8', 9, now())`);
    await ok(post("kepala", "letak", { id: randomUUID(), gudang: "GD03", itemNo: "L8", jumlah: 9, kedaluwarsa: hari(50) })); await q(`UPDATE gudang_stok SET jumlah = 0 WHERE gudang = 'GD03'`);
    await q(`UPDATE sync_state SET last_sync_timestamp = $1 WHERE module LIKE 'gudang_stok%'`, [new Date(Date.now() + 3_600_000).toISOString()]);
    await cermin.ikutiStok("GD03"); assert.deepEqual((await lot("L8", "GD03")).map((l) => l.n), [9], "gudang ini belum pernah terbaca penuh");
    await q(`INSERT INTO sync_state (module, last_sync_timestamp, status, updated_at) VALUES ('gudang_stok:GD03', $1, 'idle', now())`, [new Date(Date.now() + 3_600_000).toISOString()]);
    await cermin.ikutiStok("GD03"); assert.deepEqual(await lot("L8", "GD03"), []);
});
