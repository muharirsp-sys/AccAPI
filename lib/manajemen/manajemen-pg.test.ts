/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) Manajemen dan laba. SKEMA SEKALI-PAKAI (LIKE public.* + 0062, 0069, 0075, 0077, 0080, 0082, 0083; DROP di akhir), route ASLI, sesi Better Auth dan Accurate dipalsukan.
 * Yang dijaga: harga pokok dari nilai jurnal sama dengan rincian jurnalnya, pembagian ke barang tidak mengubah jumlah, dokumen yang gagal dibaca tidak menghapus salinan lama, laba tidak terlihat oleh petugas anggaran,
 * dan pemakaian anggaran tidak pernah terhitung dua kali. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Pool } from "pg";
import { bulanMulai } from "./aturan.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_laba_${randomUUID().slice(0, 8)}`, ASAL = "http://accurate.uji";
const TABEL = ["ramal_rinci", "user", "user_group", "group_permission", "branch", "item", "customer", "kontrol_audit_log", "sync_state", "app_setting", "accurate_oauth_session", "omzet_barang_hari", "sales_invoice", "sales_invoice_line_change", "sales_return", "retur_barang", "principal", "principal_variant", "principal_alias", "jks_master", "accurate_employee", "kalender_kerja", "kasus", "kasus_bantuan", "kasus_petugas",
    "ao_control_daily", "kunjungan_luar_rute", "no_order_reason", "omzet_hari_status", "pengganti_kunjungan", "principal_order_batch", "principal_order_line", "sales_profile", "sales_targets", "usulan_frekuensi"];
type Obj = Record<string, unknown>;
/** Jawaban rute, dibaca seperti JSON biasa. */
type J = { kode: number; error?: string } & Record<string, ReturnType<JSON["parse"]>>;
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/manajemen/route.ts"), cermin: typeof import("./cermin.ts"), hitung: typeof import("./hitung.ts"), jadwal: typeof import("./jadwal.ts");
let sesi: { id: string; name: string } | null = null, dibuka: string[] = [];
const gagalDokumen = new Set<string>(), fetchAsli = globalThis.fetch, isiAccurate = new Map<string, Obj[]>(), creds = { accessToken: "t", sessionHost: ASAL, sessionId: "s" } as never;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), TAHUN = Number(HARI.slice(0, 4));
const hari = (n: number) => { const d = new Date(`${HARI}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dmy = (t: string) => t.split("-").reverse().join("/"), K = hari(-1), L = hari(-30);
const bungkus = async (r: Response): Promise<J> => ({ ...await r.json(), kode: r.status });
const get = async (id: string, kueri: string) => { sesi = { id, name: id.toUpperCase() }; return bungkus(await rute.GET(new Request(`http://app.test/api/manajemen?${kueri}`))); };
const post = async (id: string, aksi: string, b: object = {}) => { sesi = { id, name: id.toUpperCase() }; return bungkus(await rute.POST(new Request("http://app.test/api/manajemen", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ aksi, ...b }) }))); };
const ok = async (p: Promise<J>) => { const r = await p; assert.equal(r.kode, 200, r.error); return r; };
const tolak = async (p: Promise<J>, kode: number, pesan: RegExp) => { const r = await p; assert.equal(r.kode, kode, JSON.stringify(r).slice(0, 300)); assert.match(r.error ?? "", pesan); };

let nomor = 0;
const jurnal = (t: string, transNumber: string, baris: [string, "DEBIT" | "CREDIT", number][], x: Obj = {}) => {
    const id = ++nomor, j = { id, number: `JV${id}`, transNumber, transDate: dmy(t), totalAmount: baris.filter(([, a]) => a === "DEBIT").reduce((n, [, , v]) => n + v, 0), description: `Uji ${transNumber}`, branch: { name: "Kantor Uji" }, detailJournalVoucher: baris.map(([no, amountType, primeAmount]) => ({ glAccount: { no, name: no }, amountType, primeAmount })), ...x };
    isiAccurate.set("journal-voucher", [...(isiAccurate.get("journal-voucher") ?? []), j]); return j;
};
/** Faktur menurut Accurate; yang nomornya sama diganti. */
const dagang = (x: Obj) => isiAccurate.set("sales-invoice", [...(isiAccurate.get("sales-invoice") ?? []).filter((y) => y.number !== x.number), x]);
/** Faktur dengan jurnal seperti Accurate: piutang, diskon, dan harga pokok di debit; penjualan kotor, PPN, dan persediaan di kredit. */
async function faktur(t: string, no: string, divisi: string, toko: string, sales: number, barang: [string, number, number, number][], pokok: number, simpan = true, x: Obj = {}) {
    const bruto = barang.reduce((n, b) => n + b[2], 0), dpp = barang.reduce((n, b) => n + b[3], 0), ppn = Math.round(dpp * 11) / 100, total = dpp + ppn;
    jurnal(t, no, [["110301", "DEBIT", total], ["400003", "DEBIT", bruto - dpp], ["5101", "DEBIT", pokok], ["400001", "CREDIT", bruto], ["210201", "CREDIT", ppn], ["110401", "CREDIT", pokok]]);
    if (!simpan) return;
    const id = ++nomor, isi = { totalAmount: total, masterSalesmanId: sales, tax1Amount: ppn, detailItem: barang.map(([item, qty, g, d]) => ({ item: { no: item }, quantity: qty, grossAmount: g, dppAmount: d })), ...x }, raw = JSON.stringify(isi);
    dagang({ id, number: no, transDate: dmy(t), customer: { customerNo: toko, name: toko }, branchName: divisi, branch: { name: divisi }, ...isi });
    await q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, cabang_faktur, total_amount, dpp, raw_data) VALUES ($1, $2, $3, $4, $4, $5, $6, $7, to_jsonb($8::text))`, [id, no, dmy(t), toko, divisi, total, dpp, raw]);
    for (const [item, qty, g, d] of barang) await q(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, qty, dpp, bruto, faktur) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1) ON CONFLICT DO NOTHING`, [t, divisi, sales, toko, item, qty, d, g]);
}
const jumlah = async (k: string, dari: string, sampai = dari) => Number((await q(`SELECT coalesce(sum(${k}), 0) AS n FROM laba_barang WHERE tanggal BETWEEN $1 AND $2`, [dari, sampai]))[0].n);
const barisTanggal = async (t: string) => (await q(`SELECT nomor, divisi, salesman_id::int AS s, customer_no AS k, bruto::float8 AS bruto, dpp::float8 AS dpp, pokok::float8 AS pokok FROM laba_faktur WHERE tanggal = $1 ORDER BY nomor`, [t])).map((r: Obj) => Object.values(r));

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
    const baca = (n: string) => readFile(new URL(`../../db/migrations/${n}.sql`, import.meta.url), "utf8"), ddl = await baca("0082_manajemen");
    for (const n of ["0062_pusat_barang", "0069_stok_order", "0075_gudang", "0077_pembelian"]) await pool.query(await baca(n));
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "manajemen dan laba")!;
    assert.equal((await pool.query(m.sudahAda)).rowCount, 0, "belum ada");
    await pool.query(ddl); await pool.query(ddl); // idempoten
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1);
    const rapi = (s: string) => s.slice(s.indexOf("SET lock_timeout")).replace(/\s+/g, " ").trim();
    assert.equal(rapi(m.sql), rapi(ddl), "entri migrate-pg sama dengan berkas 0082");
    for (const n of ["0080_kas_bank", "0083_tutup_buku"]) await pool.query(await baca(n)); // daftar jurnal sekaligus disalin untuk Tutup Buku
    for (const [id, ...izin] of [["lihat", "manajemen.lihat"], ["catat", "manajemen.catat"], ["setuju", "manajemen.setuju"], ["atur", "manajemen.atur"], ["luar", "gudang.lihat"]]) {
        await q(`INSERT INTO "user" (id, name, email, role) VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff')`, [id]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [id]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [id, k]);
    }
    await q(`INSERT INTO principal (id, code, name, is_active) VALUES ('p1', 'KNR', 'PT PRINCIPAL KENARI', true)`);
    await q(`INSERT INTO principal_alias (id, alias_norm, principal_id, variant_key, alias_asli, jenis, sumber) VALUES ($1, 'k9', 'p1', NULL, 'K9', 'kode_master_barang', 'uji')`, [randomUUID()]);
    for (const [id, no, nama] of [[1, "K9-A", "SABUN UJI"], [2, "K9-B", "SAMPO UJI"], [3, "Z9-C", "LAIN UJI"]]) await q(`INSERT INTO item (id, no, name) VALUES ($1, $2, $3)`, [id, no, nama]);
    for (const [id, no, nama] of [[1, "C-AA0001-KN", "TOKO MELATI"], [2, "C-BB0002-GD", "TOKO MAWAR"]]) await q(`INSERT INTO customer (id, "customerNo", name) VALUES ($1, $2, $3)`, [id, no, nama]);
    await q(`INSERT INTO accurate_employee (id, name) VALUES (11, 'SALES SATU'), (12, 'SALES DUA')`);
    await q(`INSERT INTO gudang_lpb (lpb_id, baris_id, nomor, tanggal, gudang, item_no, nama, jumlah, harga, dibaca_pada, berubah_pada) VALUES (1, 1, 'LPB1', $1, 'GD01', 'K9-A', 'A', 10, 60, now(), now()), (1, 2, 'LPB1', $1, 'GD01', 'K9-B', 'B', 10, 30, now(), now())`, [hari(-20)]);
    Object.assign(process.env, { DATABASE_URL: w.toString(), NODE_ENV: "development", ACCURATE_SYNC_USER_ID: "uji-laba", ACCURATE_TOKEN_ENCRYPTION_KEY: "kunci-uji-laba" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, role: "staff", email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    isiAccurate.set("glaccount", [["400001", "REVENUE", 5000], ["400002", "REVENUE", -100], ["400003", "REVENUE", -50], ["5101", "COGS", 3000], ["600101", "EXPENSE", 1], ["600001", "EXPENSE", 1], ["120001", "FIXED_ASSET", 1], ["110101", "CASH_BANK", 1]].map(([no, accountType, balance], id) => ({ id, no, name: `Akun ${no}`, accountType, balance })));
    globalThis.fetch = (async (alamat: string | URL, init?: RequestInit) => {
        const u = new URL(String(alamat)), balas = (x: object) => new Response(JSON.stringify(x), { headers: { "content-type": "application/json" } });
        assert.equal(u.origin, ASAL, "uji tidak boleh keluar");
        assert.equal((init?.method ?? "GET").toUpperCase(), "GET", "Accurate hanya dibaca");
        const [jenis, layanan] = u.pathname.split("/api/")[1].split("/"), semua = isiAccurate.get(jenis) ?? [];
        if (layanan === "detail.do") { const id = u.searchParams.get("id")!; dibuka.push(id); return gagalDokumen.has(id) ? balas({ s: false, d: ["Dokumen terkunci"] }) : balas({ s: true, d: semua.find((x) => String(x.id) === id) }); }
        const t = u.searchParams.get("filter.transDate.val"), d = semua.filter((x) => !t || x.transDate === t);
        return balas({ s: true, d, sp: { pageCount: 1, rowCount: d.length } });
    }) as typeof fetch;
    process.chdir(mkdtempSync(path.join(os.tmpdir(), "uji-laba-")));
    [rute, cermin, hitung, jadwal] = [await import("../../app/api/manajemen/route.ts"), await import("./cermin.ts"), await import("./hitung.ts"), await import("./jadwal.ts")];
});
after(async () => { if (!PG_URL) return; globalThis.fetch = fetchAsli; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });

test("Q296: harga pokok faktur dari nilai jurnalnya, retur dan biaya dari rinciannya, penerimaan tanpa potongan tidak dibuka", { skip }, async () => {
    await faktur(K, "INV/KN/1", "KINO NON FOOD", "C-AA0001-KN", 11, [["K9-A", 10, 1000, 900], ["K9-B", 10, 500, 500]], 900);
    await faktur(K, "INV/GD/2", "GODREJ", "C-BB0002-GD", 12, [["Z9-C", 5, 400, 380]], 300);
    const hilang = "INV/GD/3"; await faktur(K, hilang, "GODREJ", "C-BB0002-GD", 12, [["Z9-C", 1, 80, 80]], 60, false);
    jurnal(K, "RJN/2026/KN001", [["400002", "DEBIT", 100], ["400003", "CREDIT", 10], ["210201", "DEBIT", 9.9], ["110301", "CREDIT", 99.9], ["110401", "DEBIT", 60], ["5101", "CREDIT", 60]]); const kosong = jurnal(K, "RJN/2026/KN001", [["110401", "DEBIT", 0], ["5101", "CREDIT", 0]]);
    await q(`INSERT INTO sales_return (id, number, trans_date, customer_no, customer_name, total_amount) VALUES (900, 'RJN/2026/KN001', $1, 'C-AA0001-KN', 'TOKO MELATI', 99.9)`, [dmy(K)]);
    await q(`INSERT INTO retur_barang (retur_id, total, barang) VALUES (900, 99.9, '[{"no":"K9-A","dpp":90,"qty":1}]')`);
    jurnal(K, "EXP/1", [["600101", "DEBIT", 200], ["110101", "CREDIT", 200]]); jurnal(K, "ALT/1", [["120001", "DEBIT", 700], ["110101", "CREDIT", 700]]);
    const bulat = jurnal(K, "SR/1", [["110101", "DEBIT", 999], ["110301", "CREDIT", 999]]), potong = jurnal(K, "SR/2", [["600001", "DEBIT", 150], ["110101", "DEBIT", 850], ["110301", "CREDIT", 1000]]);
    isiAccurate.set("sales-receipt", [{ id: 1, number: "SR/1", totalDiscount: 12, transDate: dmy(K) }, { id: 2, number: "SR/2", totalDiscount: 150, transDate: dmy(K) }]);
    await assert.rejects(cermin.bacaHari(creds, K), /daftar akun belum terbaca/); await cermin.bacaAkun(creds); dibuka = [];
    const h = await cermin.bacaHari(creds, K);
    assert.deepEqual(h, { faktur: 3, retur: 1, lain: 3, belum: 1 });
    assert.ok(!dibuka.includes(String(bulat.id)) && !dibuka.includes(String(kosong.id)) && dibuka.includes(String(potong.id)));
    assert.equal(dibuka.length, 4, "faktur tidak pernah dibuka satu per satu");
    assert.deepEqual(await barisTanggal(K), [["INV/GD/2", "GODREJ", 12, "C-BB0002-GD", 400, 380, 300], ["INV/KN/1", "KINO NON FOOD", 11, "C-AA0001-KN", 1500, 1400, 900], ["RJN/2026/KN001", "KINO NON FOOD", 11, "C-AA0001-KN", 100, 90, 60]]);
    dibuka = []; await cermin.bacaHari(creds, K); assert.equal(dibuka.length, 0, "yang nilainya sama tidak dibuka lagi");
    // Retur dibuka lagi sesudah 30 hari, ketika penjualan per barangnya sudah dibuang: Salesnya tidak ikut hilang.
    await q(`UPDATE laba_faktur SET dibaca_pada = now() - interval '40 days' WHERE jenis = 'retur'`); await q(`UPDATE omzet_barang_hari SET customer_no = 'x' || customer_no`); await cermin.bacaHari(creds, K); await q(`UPDATE omzet_barang_hari SET customer_no = substr(customer_no, 2)`);
    assert.deepEqual((await barisTanggal(K))[2].slice(0, 4), ["RJN/2026/KN001", "KINO NON FOOD", 11, "C-AA0001-KN"]);
});

test("faktur tanpa PPN dihitung dari totalnya, dan faktur yang rinciannya belum tersimpan diambil dulu dari Accurate", { skip }, async () => {
    const T = hari(-60), polos = "INV/KN/60";
    jurnal(T, polos, [["110301", "DEBIT", 290], ["400003", "DEBIT", 10], ["5101", "DEBIT", 200], ["400001", "CREDIT", 300], ["110401", "CREDIT", 200]]);
    const isi = (totalAmount: number, x: Obj) => ({ totalAmount, masterSalesmanId: 11, tax1Amount: 0, detailItem: [{ item: { no: "K9-A" }, quantity: 3, unitPrice: 100, grossAmount: 300, ...x }] });
    await q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, cabang_faktur, total_amount, dpp, raw_data) VALUES (6001, $1, $2, 'C-AA0001-KN', 'KINO NON FOOD', 290, 0, to_jsonb($3::text))`, [polos, dmy(T), JSON.stringify(isi(290, { dppAmount: 0 }))]); dagang({ id: 6001, number: polos, transDate: dmy(T), ...isi(290, { dppAmount: 0 }) });
    jurnal(T, "INV/KN/61", [["110301", "DEBIT", 111], ["5101", "DEBIT", 70], ["400001", "CREDIT", 100], ["210201", "CREDIT", 11], ["110401", "CREDIT", 70]]);
    await q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, total_amount, raw_data) VALUES (6002, 'INV/KN/61', $1, 'C-AA0001-KN', 111, to_jsonb('{}'::text))`, [dmy(T)]);
    dagang({ id: 6002, number: "INV/KN/61", transDate: dmy(T), customer: { customerNo: "C-AA0001-KN", name: "TOKO MELATI" }, branchName: "KINO NON FOOD", branch: { name: "KINO NON FOOD" }, ...isi(111, { quantity: 1, grossAmount: 100, dppAmount: 100 }), tax1Amount: 11 });
    assert.equal((await cermin.bacaHari(creds, T)).belum, 0);
    assert.deepEqual(await barisTanggal(T), [["INV/KN/60", "KINO NON FOOD", 11, "C-AA0001-KN", 300, 290, 200], ["INV/KN/61", "KINO NON FOOD", 11, "C-AA0001-KN", 100, 100, 70]]);
    assert.equal(Number((await q(`SELECT sum(dpp) AS n FROM omzet_barang_hari WHERE tanggal = $1`, [T]))[0].n), 100, "penjualan per barang ikut dihitung ulang");
    dibuka = []; await cermin.bacaHari(creds, T); assert.equal(dibuka.length, 0, "yang sudah lengkap tidak diambil lagi");
    for (const t of ["laba_faktur", "laba_hari", "omzet_barang_hari"]) await q(`DELETE FROM ${t} WHERE tanggal = $1`, [T]);
    isiAccurate.set("journal-voucher", isiAccurate.get("journal-voucher")!.filter((j) => j.transDate !== dmy(T)));
});

test("faktur yang salinannya tertinggal atau bentuknya lain tidak dihitung dengan angka lama", { skip }, async () => {
    const T = hari(-61), nomor = ["A", "B", "C", "D", "E", "F"].map((x) => `INV/KN/61${x}`), isi: [string, number, number, number][] = [["K9-A", 1, 100, 100]];
    await faktur(T, nomor[0], "KINO NON FOOD", "C-AA0001-KN", 11, isi, 70); await faktur(T, nomor[1], "KINO NON FOOD", "C-AA0001-KN", 11, isi, 60, true, { inclusiveTax: true }); await faktur(T, nomor[2], "KINO NON FOOD", "C-AA0001-KN", 11, isi, 60, true, { invoiceDp: true });
    await faktur(T, nomor[3], "KINO NON FOOD", "C-AA0001-KN", 11, isi, 60, true, { totalExpense: 9 }); await faktur(T, nomor[4], "KINO NON FOOD", "C-AA0001-KN", 11, isi, -40); await faktur(T, nomor[5], "KINO NON FOOD", "C-AA0001-KN", 11, isi, 60, true, { tax1Amount: 30 });
    dibuka = []; assert.equal((await cermin.bacaHari(creds, T)).belum, 5, "PPN di dalam harga, uang muka, biaya tambahan, harga pokok minus, dan total yang tidak cocok"); assert.deepEqual(await barisTanggal(T), [[nomor[0], "KINO NON FOOD", 11, "C-AA0001-KN", 100, 100, 70]]); assert.equal(dibuka.length, 0, "salinannya sudah sama, jadi tidak diambil ulang");
    // Fakturnya diubah di Accurate: totalnya 222 dengan harga pokok 150, sedangkan salinan di sini masih 111.
    const semua = isiAccurate.get("journal-voucher")!, j = semua.find((x) => x.transNumber === nomor[0])!, f = isiAccurate.get("sales-invoice")!.find((x) => x.number === nomor[0])!; j.totalAmount = 200 + 22 + 150;
    Object.assign(f, { totalAmount: 222, tax1Amount: 22, detailItem: [{ item: { no: "K9-A" }, quantity: 2, grossAmount: 200, dppAmount: 200 }] }); gagalDokumen.add(String(f.id));
    assert.equal((await cermin.bacaHari(creds, T)).belum, 6, "belum bisa diambil: disebut belum, bukan memakai angka lama"); assert.deepEqual(await barisTanggal(T), []);
    gagalDokumen.clear(); assert.equal((await cermin.bacaHari(creds, T)).belum, 5); assert.deepEqual(await barisTanggal(T), [[nomor[0], "KINO NON FOOD", 11, "C-AA0001-KN", 200, 200, 150]]);
    // Harga dan potongannya diubah bersamaan, jadi totalnya tetap: jurnalnya yang memberi tahu.
    j.totalAmount = 222 + 40 + 150; Object.assign(f, { detailItem: [{ item: { no: "K9-A" }, quantity: 2, grossAmount: 240, dppAmount: 200 }] }); await cermin.bacaHari(creds, T); assert.deepEqual(await barisTanggal(T), [[nomor[0], "KINO NON FOOD", 11, "C-AA0001-KN", 240, 200, 150]]);
    // Diubah lagi, tetapi rinciannya gagal diambil: hitungan lamanya bertahan utuh dan tanggalnya dihitung belum selesai, bukan jurnal baru dengan rincian lama.
    j.totalAmount = 222 + 80 + 150; Object.assign(f, { detailItem: [{ item: { no: "K9-A" }, quantity: 2, grossAmount: 280, dppAmount: 200 }] }); gagalDokumen.add(String(f.id)); await assert.rejects(cermin.bacaHari(creds, T), /1 faktur belum sama dengan Accurate/);
    assert.deepEqual(await barisTanggal(T), [[nomor[0], "KINO NON FOOD", 11, "C-AA0001-KN", 240, 200, 150]]); assert.equal((await q(`SELECT kurang FROM laba_hari WHERE tanggal = $1`, [T]))[0].kurang, 1);
    gagalDokumen.clear(); await cermin.bacaHari(creds, T); assert.deepEqual(await barisTanggal(T), [[nomor[0], "KINO NON FOOD", 11, "C-AA0001-KN", 280, 200, 150]]); assert.equal((await q(`SELECT kurang FROM laba_hari WHERE tanggal = $1`, [T]))[0].kurang, 0);
    // Accurate menghitung ulang harga pokoknya saja: fakturnya tidak disentuh, jadi cukup dihitung dari salinan.
    j.totalAmount = 222 + 80 + 160; f.lastUpdate = "01/09/2026 08:00:00"; dibuka = []; await cermin.bacaHari(creds, T); assert.equal(dibuka.length, 0); assert.deepEqual(await barisTanggal(T), [[nomor[0], "KINO NON FOOD", 11, "C-AA0001-KN", 280, 200, 160]]);
    for (const t of ["laba_faktur", "laba_hari", "omzet_barang_hari", "omzet_hari_status"]) await q(`DELETE FROM ${t} WHERE tanggal = $1`, [T]); isiAccurate.set("journal-voucher", semua.filter((x) => x.transDate !== dmy(T)));
});

test("faktur yang belum kebagian diambil ulang membuat tanggalnya dibaca lagi, bukan menunggu seminggu", { skip }, async () => {
    const T = hari(-62), semua = isiAccurate.get("journal-voucher")!;
    for (let i = 0; i < 43; i++) { const n = `INV/KN/62${i}`; await faktur(T, n, "KINO NON FOOD", "C-AA0001-KN", 11, [["K9-A", 1, 100, 100]], 70, false); dagang({ id: 62000 + i, number: n, transDate: dmy(T), totalAmount: 111, tax1Amount: 11, masterSalesmanId: 11, customer: { customerNo: "C-AA0001-KN", name: "TOKO MELATI" }, branchName: "KINO NON FOOD", branch: { name: "KINO NON FOOD" }, detailItem: [{ item: { no: "K9-A" }, quantity: 1, grossAmount: 100, dppAmount: 100 }] }); }
    await assert.rejects(cermin.bacaHari(creds, T), /3 faktur belum sama dengan Accurate/); assert.deepEqual((await q(`SELECT belum, kurang FROM laba_hari WHERE tanggal = $1`, [T]))[0], { belum: 3, kurang: 3 }); assert.ok((await cermin.hariBaca(HARI, 500, new Date(Date.now() + 30 * 60_000))).includes(T));
    assert.equal((await cermin.bacaHari(creds, T)).belum, 0); assert.equal((await q(`SELECT kurang FROM laba_hari WHERE tanggal = $1`, [T]))[0].kurang, 0);
    // Ke-43 faktur diubah sekaligus dengan total tetap: 40 dibaca dulu, tiga sisanya menunggu dengan hitungan lama, lalu semuanya benar.
    for (const x of isiAccurate.get("journal-voucher")!.filter((y) => y.transDate === dmy(T))) x.totalAmount = 111 + 40 + 70; for (const x of isiAccurate.get("sales-invoice")!.filter((y) => y.transDate === dmy(T))) x.detailItem = [{ item: { no: "K9-A" }, quantity: 1, grossAmount: 140, dppAmount: 100 }];
    const isi = async () => (await q(`SELECT bruto::int AS b, pokok::int AS p, count(*)::int AS n FROM laba_faktur WHERE tanggal = $1 GROUP BY 1, 2 ORDER BY 1`, [T])).map((r: Obj) => [r.b, r.p, r.n]), lagi = (menit: number) => cermin.hariBaca(HARI, 500, new Date(Date.now() + menit * 60_000));
    await assert.rejects(cermin.bacaHari(creds, T), /3 faktur belum sama dengan Accurate/); assert.deepEqual(await isi(), [[100, 70, 3], [140, 70, 40]]); assert.ok((await lagi(21)).includes(T), "ada kemajuan, jadi jedanya tetap 20 menit"); await cermin.bacaHari(creds, T); assert.deepEqual(await isi(), [[140, 70, 43]]);
    for (const t of ["laba_faktur", "laba_hari", "omzet_barang_hari", "omzet_hari_status"]) await q(`DELETE FROM ${t} WHERE tanggal = $1`, [T]); isiAccurate.set("journal-voucher", semua.filter((x) => x.transDate !== dmy(T)));
});

test("dokumen yang gagal dibaca tidak menghapus salinan lama; yang dihapus di Accurate ikut hilang", { skip }, async () => {
    const semua = isiAccurate.get("journal-voucher")!, exp = semua.find((j) => j.transNumber === "EXP/1")!, baru = jurnal(K, "EXP/2", [["600101", "DEBIT", 50], ["110101", "CREDIT", 50]]);
    Object.assign(exp, { totalAmount: 250, detailJournalVoucher: [{ glAccount: { no: "600101" }, amountType: "DEBIT", primeAmount: 250 }] }); gagalDokumen.add(String(exp.id));
    await assert.rejects(cermin.bacaHari(creds, K), /1 dari 5 jurnal belum terbaca/);
    const biaya = async () => (await q(`SELECT nomor, nilai::float8 AS n FROM laba_baris WHERE akun = '600101' ORDER BY nomor`)).map((r: Obj) => [r.nomor, r.n]);
    assert.deepEqual(await biaya(), [["EXP/1", 200], ["EXP/2", 50]], "yang gagal memakai isi lama, yang lain tetap masuk");
    assert.equal((await q(`SELECT kurang FROM laba_hari WHERE tanggal = $1`, [K]))[0].kurang, 1); assert.ok(await hitung.hitungBarang(K) > 0, "harinya tetap dibagi ke barang supaya semua tingkat berjumlah sama");
    const nanti = new Date(Date.now() + 30 * 60_000); assert.ok(!(await cermin.hariBaca(HARI, 500)).includes(K), "ditunda sebentar"); assert.ok((await cermin.hariBaca(HARI, 3, nanti)).includes(K), "lalu dibaca lagi"); await tolakKepala();
    gagalDokumen.clear(); isiAccurate.set("journal-voucher", isiAccurate.get("journal-voucher")!.filter((j) => j !== baru)); await cermin.bacaHari(creds, K);
    assert.deepEqual(await biaya(), [["EXP/1", 250]]);
    // Salinan jurnal untuk Tutup Buku yang gagal tetap disebut, tanpa menahan labanya; tanggalnya dibaca lagi.
    const kapan = async () => Number((await q(`SELECT dibaca_pada FROM laba_hari WHERE tanggal = $1`, [K]))[0].dibaca_pada), semula = await kapan(); await q(`DELETE FROM jurnal_hari WHERE tanggal = $1`, [K]); await q(`ALTER TABLE jurnal_daftar RENAME TO jurnal_daftar_x`);
    await assert.rejects(cermin.bacaHari(creds, K), /salinan jurnal belum tersimpan/); await q(`ALTER TABLE jurnal_daftar_x RENAME TO jurnal_daftar`); assert.notEqual(await kapan(), semula); assert.ok((await cermin.hariBaca(HARI, 500, nanti)).includes(K)); await cermin.bacaHari(creds, K); assert.equal((await q(`SELECT count(*)::int AS n FROM jurnal_hari WHERE tanggal = $1`, [K]))[0].n, 1);
});

/** Hari yang belum terbaca seluruhnya dihitung belum selesai, dan petugas anggaran tidak menerima angka penjualan maupun harga pokok. */
async function tolakKepala() {
    const n = async () => (await ok(get("lihat", "bagian=laba&periode=28"))).kepala.belumHari as number, semula = await n(); await q(`UPDATE laba_hari SET kurang = 0 WHERE tanggal = $1`, [K]); assert.equal(await n(), semula - 1); await q(`UPDATE laba_hari SET kurang = 1 WHERE tanggal = $1`, [K]);
    assert.deepEqual(Object.keys((await ok(get("catat", "bagian=anggaran"))).kepala), ["belumHari"]);
}
test("harga pokok dibagi ke barang tanpa mengubah jumlahnya", { skip }, async () => {
    await hitung.hitungBarang(K);
    assert.deepEqual([await jumlah("dpp", K), await jumlah("pokok", K), await jumlah("retur", K), await jumlah("retur_pokok", K)], [1780, 1200, 90, 60]);
    const r = Object.fromEntries((await q(`SELECT item_no, pokok::float8 AS p, dpp::float8 AS d FROM laba_barang WHERE tanggal = $1`, [K])).map((x: Obj) => [`${x.item_no}`, [x.d, x.p]]));
    assert.deepEqual([r["K9-A"], r["K9-B"], r["Z9-C"]], [[900, 600], [500, 300], [380, 300]], "menurut jumlah x harga beli; tanpa harga beli menurut nilai jual");
    await hitung.hitungBarang(K); assert.equal(await jumlah("pokok", K), 1200, "diulang tidak menggandakan");
    // Retur yang rincian barangnya belum terbaca tidak disebut sebagai principal yang belum dikenali.
    await q(`UPDATE retur_barang SET barang = '[]' WHERE retur_id = 900`); await hitung.hitungBarang(K); await hitung.hitungAngka(K);
    assert.deepEqual((await q(`SELECT kunci, nama, retur::float8 AS r FROM laba_angka WHERE periode = '28' AND tingkat = 'principal' AND kunci IN ('', '-') ORDER BY kunci`)).map((x: Obj) => Object.values(x)).sort(), [["", "Principal belum dikenali", 0], ["-", "Rincian barang belum terbaca", 90]]);
    assert.deepEqual((await ok(get("lihat", "bagian=telusur&periode=28&tingkat=principal&kunci=-"))).rows.map((x: J) => [x.kunci, x.bersih]), [["", -90]]);
    await q(`UPDATE retur_barang SET barang = '[{"no":"K9-A","dpp":90,"qty":1}]' WHERE retur_id = 900`); await hitung.hitungBarang(K);
    // Penjualan per barang dibuang sesudah enam bulan: pembagian lamanya tetap, dan perubahan sesudahnya tidak hilang.
    const isi = async () => (await q(`SELECT item_no, divisi, dpp::float8 AS d, pokok::float8 AS p FROM laba_barang WHERE tanggal = $1 ORDER BY 1, 2`, [K])).map((x: Obj) => Object.values(x)), semula = await isi(), omzet = await q(`DELETE FROM omzet_barang_hari WHERE tanggal = $1 RETURNING to_jsonb(omzet_barang_hari.*) AS j`, [K]);
    await hitung.hitungBarang(K); assert.deepEqual(await isi(), semula); await q(`UPDATE laba_faktur SET pokok = pokok + 7 WHERE nomor = 'INV/GD/2'`); await hitung.hitungBarang(K); await hitung.hitungBarang(K);
    assert.deepEqual(await isi(), [["", "GODREJ", 0, 7], ...semula]); await q(`UPDATE laba_faktur SET pokok = pokok - 7 WHERE nomor = 'INV/GD/2'`); await q(`INSERT INTO omzet_barang_hari SELECT (jsonb_populate_record(NULL::omzet_barang_hari, j)).* FROM jsonb_array_elements($1::jsonb) j`, [JSON.stringify(omzet.map((x: Obj) => x.j))]); await hitung.hitungBarang(K); assert.deepEqual(await isi(), semula);
});

test("Q269, Q295: susunan laba tiap tingkat berjumlah sama, dan bisa ditelusuri sampai dokumennya", { skip }, async () => {
    await hitung.hitungAngka(K);
    const total = async (t: string) => (await q(`SELECT sum(dpp)::float8 AS dpp, sum(pokok)::float8 AS pokok, sum(retur)::float8 AS retur, sum(retur_pokok)::float8 AS rp FROM laba_angka WHERE periode = '28' AND tingkat = $1`, [t]))[0];
    for (const t of ["total", "divisi", "toko", "sales", "kota", "barang", "principal"]) assert.deepEqual(await total(t), { dpp: 1780, pokok: 1200, retur: 90, rp: 60 }, t);
    const l = await ok(get("lihat", "bagian=laba&periode=28"));
    assert.deepEqual([l.kini.bersih, l.kini.untung, l.kini.biaya, l.kini.akhir], [1690, 550, { administrasi: 250, pemasaran: 150 }, 150]);
    assert.equal(l.divisi.reduce((n: number, d: J) => n + d.akhir, 0), 150, "biaya bersama habis dibagi ke divisi");
    assert.equal((await ok(get("lihat", "bagian=rinci&periode=28&tingkat=toko&cari=melati"))).rows[0].untung, 1400 - 900 - 30);
    assert.deepEqual((await ok(get("lihat", "bagian=telusur&periode=28&tingkat=toko&kunci=C-AA0001"))).rows.map((r: J) => [r.judul, r.bersih, r.untung]), [["INV/KN/1", 1400, 500], ["RJN/2026/KN001", -90, -30]]);
    assert.deepEqual((await ok(get("lihat", "bagian=telusur&periode=28&tingkat=principal&kunci=KNR"))).rows.map((r: J) => r.kunci).sort(), ["K9-A", "K9-B"]);
    assert.deepEqual((await ok(get("lihat", "bagian=biaya&periode=28&kunci=600101"))).rows.map((r: J) => [r.nomor, r.nilai]), [["EXP/1", 250]]);
    assert.equal((await ok(get("lihat", "bagian=rinci&periode=28&tingkat=barang&cari=%25"))).rows.length, 0, "tanda persen dicari apa adanya");
    for (const u of ["penjualan", "untung", "margin", "turun", "retur"]) for (const t of ["divisi", "kategori", "merek", "sales", "kota"]) await ok(get("lihat", `bagian=rinci&periode=28&tingkat=${t}&urut=${u}`));
    for (const t of ["divisi", "sales", "kota", "barang", "kategori", "merek"]) await ok(get("lihat", `bagian=telusur&periode=28&tingkat=${t}&kunci=X`));
});

test("izin: laba tidak terlihat oleh petugas anggaran, dan yang hanya melihat tidak bisa mencatat", { skip }, async () => {
    await tolak(get("luar", "bagian=ringkas"), 403, /belum diberi izin/);
    for (const b of ["ringkas", "laba", "rinci", "telusur", "biaya", "perkiraan", "keputusan", "simulasi", "atur"]) await tolak(get("catat", `bagian=${b}&periode=28&tingkat=divisi`), 403, /hanya bisa membuka bagian Anggaran/);
    await ok(get("catat", "bagian=anggaran"));
    for (const [id, aksi] of [["lihat", "usul"], ["lihat", "ajukan"], ["catat", "putus"], ["catat", "keputusan"], ["setuju", "setelan"], ["setuju", "koreksi"], ["lihat", "tautkan"]]) await tolak(post(id, aksi), 403, /hanya untuk/);
    await tolak(post("setuju", "toString"), 400, /tidak dikenal/);
    const r = await ok(get("lihat", "bagian=ringkas")); assert.equal(r.kemarin.untung, 550); assert.equal(r.kas, null, "kas yang belum terbaca tidak menutup ringkasan"); assert.ok(r.divisi.every((d: J) => d.kondisi === "kurang"), "hari yang belum terbaca tidak disebut baik");
});

const pos = (x: object = {}) => ({ id: randomUUID(), akun: "600101", divisi: "", awal: Array(12).fill(1000), dasar: "Realisasi tiga bulan", ...x }), ajuan = (anggaranId: string, x: object = {}) => ({ id: randomUUID(), anggaranId, jenis: "pakai", bulan: Number(K.slice(5, 7)), nilai: 300, keperluan: "Alat tulis", dampak: "", ...x });
test("Q315-Q321: anggaran, komitmen, realisasi dari jurnal, dan kelebihan yang harus beralasan", { skip }, async () => {
    const mulai = bulanMulai(TAHUN), P = pos(), A = pos({ akun: "120001", nama: "Rak gudang", investasi: { manfaat: "Barang tidak menumpuk", umur: 8, pemeliharaan: 0, pilihan: "Menyewa" } }), B = Number(K.slice(5, 7)), tahunK = Number(K.slice(0, 4));
    if (tahunK !== TAHUN) return; // 1 Januari: jurnal kemarin milik tahun lalu.
    await tolak(post("catat", "usul", { tahun: TAHUN, pos: [pos({ awal: [1] })] }), 400, /12 bulan/); await tolak(post("catat", "usul", { tahun: TAHUN, pos: [pos({ akun: "5101" })] }), 400, /tidak dikenal/); await tolak(post("catat", "usul", { tahun: TAHUN, pos: [{ ...A, investasi: { manfaat: "x" } }] }), 400, /umur pakai/);
    await ok(post("catat", "usul", { tahun: TAHUN, pos: [P, A] })); assert.equal((await ok(post("catat", "usul", { tahun: TAHUN, pos: [P, A] }))).jumlah, 0, "terkirim dua kali tidak menggandakan");
    await tolak(post("catat", "usul", { tahun: TAHUN, pos: [pos()] }), 409, /sudah ada/); await tolak(post("catat", "ajukan", ajuan(P.id)), 409, /belum disetujui/);
    await ok(post("setuju", "putus", { id: [P.id, A.id], putusan: "berlaku" })); await tolak(post("setuju", "putus", { id: [P.id], putusan: "berlaku" }), 409, /sudah diputuskan/);
    const isi = async (id: string) => (await ok(get("catat", `bagian=anggaran&tahun=${TAHUN}`))).pos.find((p: Obj) => p.id === id).isi, penuh = 1000 * (B - mulai) - 250;
    assert.equal((await isi(P.id)).realisasi[B - 1], 250);
    const besar = ajuan(P.id, { nilai: penuh + 40 }); await tolak(post("catat", "ajukan", besar), 400, /melebihi anggaran Rp 40/);
    const lebih = { ...besar, dampak: "Pengiriman tertunda" }; assert.equal((await ok(post("catat", "ajukan", lebih))).lebih, 40);
    await tolak(post("catat", "putusAjuan", { id: lebih.id, putusan: "disetujui", lebih: 40 }), 403, /berwenang menyetujui/); await tolak(post("setuju", "putusAjuan", { id: lebih.id, putusan: "disetujui", lebih: 0 }), 409, /Sisa anggarannya berubah/);
    await ok(post("setuju", "putusAjuan", { id: lebih.id, putusan: "disetujui", lebih: 40 })); assert.equal((await isi(P.id)).komitmen[B - 1], penuh + 40);
    assert.deepEqual((await ok(get("catat", `bagian=jurnal&kunci=${lebih.id}`))).rows.map((r: J) => r.nomor), ["EXP/1"]);
    await tolak(post("catat", "tautkan", { id: lebih.id, jurnal: "ALT/1" }), 400, /tidak ada di akun/); await tolak(post("catat", "tautkan", { id: lebih.id, jurnal: "EXP/1", alasan: "x" }), 403, /hanya menutup Rp.250 dari/); await tolak(post("setuju", "tautkan", { id: lebih.id, jurnal: "EXP/1" }), 400, /Tulis alasan/); for (let i = 0; i < 2; i++) await ok(post("setuju", "tautkan", { id: lebih.id, jurnal: "EXP/1", alasan: "Harganya turun" }));
    assert.deepEqual([(await isi(P.id)).komitmen[B - 1], (await isi(P.id)).realisasi[B - 1]], [0, 250], "komitmen lepas, realisasinya tidak terhitung dua kali");
    const kedua = ajuan(P.id); await ok(post("catat", "ajukan", kedua)); await ok(post("setuju", "putusAjuan", { id: kedua.id, putusan: "disetujui", lebih: 0 })); await tolak(post("catat", "tautkan", { id: kedua.id, jurnal: "EXP/1" }), 400, /sudah dipasangkan/);
    await tolak(post("catat", "putusAjuan", { id: kedua.id, putusan: "batal", alasan: "tidak jadi" }), 409, /sudah diputuskan/); await ok(post("setuju", "putusAjuan", { id: kedua.id, putusan: "batal", alasan: "tidak jadi" }));
    // Satu jurnal 90 melunasi pengajuan 40 dan 50; yang ketiga tidak kebagian, dan pemakaiannya tetap 90.
    await q(`INSERT INTO laba_baris (jurnal_id, urut, tanggal, nomor, divisi, akun, nilai, ket) SELECT jurnal_id, 99, tanggal, 'EXP/BAGI', divisi, akun, 90, 'Alat tulis' FROM laba_baris WHERE nomor = 'EXP/1' AND akun = '600101' LIMIT 1`);
    const tiga = [40, 50, 10].map((nilai) => ajuan(P.id, { nilai })); for (const x of tiga) { await ok(post("catat", "ajukan", x)); await ok(post("setuju", "putusAjuan", { id: x.id, putusan: "disetujui", lebih: 0 })); }
    for (const x of tiga.slice(0, 2)) await ok(post("catat", "tautkan", { id: x.id, jurnal: "EXP/BAGI" })); await tolak(post("catat", "tautkan", { id: tiga[2].id, jurnal: "EXP/BAGI" }), 400, /sudah dipasangkan/);
    assert.deepEqual([(await isi(P.id)).komitmen[B - 1], (await isi(P.id)).realisasi[B - 1]], [10, 340]);
    await ok(post("setuju", "putusAjuan", { id: tiga[2].id, putusan: "batal", alasan: "tidak jadi" })); await q(`DELETE FROM laba_baris WHERE nomor = 'EXP/BAGI'`);
    // Satu voucher untuk dua divisi: tiap pos hanya melihat baris divisinya, dan pos semua divisi hanya melihat divisi yang tidak punya pos sendiri.
    const [D1, D2, D0] = ["KINO NON FOOD", "GODREJ", ""].map((divisi) => pos({ akun: "600001", divisi })); await ok(post("catat", "usul", { tahun: TAHUN, pos: [D1, D2, D0] })); await ok(post("setuju", "putus", { id: [D1.id, D2.id, D0.id], putusan: "berlaku" }));
    for (const [i, d, n] of [[97, "KINO NON FOOD", 500], [98, "GODREJ", 400]] as const) await q(`INSERT INTO laba_baris (jurnal_id, urut, tanggal, nomor, divisi, akun, nilai, ket) SELECT jurnal_id, $1, tanggal, 'EXP/GAB', $2, '600001', $3, 'Gabungan' FROM laba_baris WHERE nomor = 'EXP/1' AND akun = '600101' LIMIT 1`, [i, d, n]);
    const [g1, g2, g0] = [[D1, 500], [D2, 400], [D0, 100]].map(([p, nilai]) => ajuan((p as Obj).id as string, { nilai })); for (const x of [g1, g2, g0]) { await ok(post("catat", "ajukan", x)); await ok(post("setuju", "putusAjuan", { id: x.id, putusan: "disetujui", lebih: 0 })); }
    const lihat = async (id: string) => (await ok(get("catat", `bagian=jurnal&kunci=${id}`))).rows.filter((r: J) => r.nomor === "EXP/GAB").map((r: J) => [r.nilai, r.sisa, r.sama]);
    assert.deepEqual([await lihat(g1.id), await lihat(g2.id), await lihat(g0.id)], [[[500, 500, true]], [[400, 400, true]], []]); await ok(post("catat", "tautkan", { id: g1.id, jurnal: "EXP/GAB" })); await ok(post("catat", "tautkan", { id: g2.id, jurnal: "EXP/GAB" })); await tolak(post("catat", "tautkan", { id: g0.id, jurnal: "EXP/GAB" }), 400, /tidak ada di akun/);
    assert.deepEqual([(await isi(D1.id)).realisasi[B - 1], (await isi(D1.id)).komitmen[B - 1], (await isi(D2.id)).realisasi[B - 1], (await isi(D2.id)).komitmen[B - 1]], [500, 0, 400, 0]); await q(`DELETE FROM laba_baris WHERE nomor = 'EXP/GAB'`);
    assert.equal((await isi(A.id)).realisasi[B - 1], 0, "aset baru dihitung sesudah jurnalnya dipasangkan");
    const rak = ajuan(A.id, { nilai: 700 }); await ok(post("catat", "ajukan", rak)); await ok(post("setuju", "putusAjuan", { id: rak.id, putusan: "disetujui", lebih: 0 })); await ok(post("catat", "tautkan", { id: rak.id, jurnal: "ALT/1" })); assert.equal((await isi(A.id)).realisasi[B - 1], 700);
    const pindah = ajuan(P.id, { jenis: "pindah", nilai: 5000, keId: A.id, keBulan: B }); await tolak(post("catat", "ajukan", pindah), 400, /Sisa yang bisa dipindahkan/); const kecil = { ...pindah, nilai: 100 }; await ok(post("setuju", "ajukan", kecil));
    await tolak(post("setuju", "putusAjuan", { id: kecil.id, putusan: "disetujui", lebih: 0 }), 400, /usulan Anda sendiri/); await ok(post("setuju", "putusAjuan", { id: kecil.id, putusan: "disetujui", lebih: 0, alasan: "Sudah dibahas" }));
    assert.deepEqual([(await isi(P.id)).kini[B - 1], (await isi(A.id)).kini[B - 1]], [900, 1100]);
    // Di bulan pertama tahun anggaran belum ada sisa bulan sebelumnya, jadi yang sudah terpakai (250) membatasinya.
    await tolak(post("catat", "ajukan", ajuan(P.id, { jenis: "revisi", nilai: -901 })), 400, new RegExp(`bisa dikurangi dari bulan itu Rp ${Math.min(900, penuh - 100)}\\.`)); if (mulai) await tolak(post("catat", "ajukan", ajuan(P.id, { bulan: mulai })), 400, /dihitung sejak September/);
    assert.deepEqual((await ok(get("catat", `bagian=anggaran&tahun=${TAHUN}`))).pos.find((p: Obj) => p.id === P.id).awal, Array.from({ length: 12 }, (_, i) => (i < mulai ? 0 : 1000)), "bulan yang pemakaiannya tidak terbaca tidak dianggarkan"); await tolak(get("catat", "bagian=anggaran&tahun=2026.5"), 400, /./);
});

test("Q272-Q273: keputusan menyimpan angka saat itu dan hasilnya sendiri", { skip }, async () => {
    const k = { id: randomUUID(), masalah: "Untung tipis", divisi: "KINO NON FOOD", ukuran: "untung", saran: "", putusan: "Kurangi potongan", alasan: "Di bawah batas", pic: "SPV", target: 600, evaluasi: hari(14) };
    await tolak(post("setuju", "keputusan", { ...k, evaluasi: HARI }), 400, /sesudah hari ini/); await tolak(post("setuju", "keputusan", { ...k, divisi: "ASING" }), 400, /tidak dikenal/);
    await ok(post("setuju", "keputusan", k)); await ok(post("setuju", "keputusan", k)); await tolak(post("setuju", "keputusan", { ...k, putusan: "Lain" }), 409, /sudah tersimpan/);
    let r = (await ok(get("lihat", "bagian=keputusan"))).rows; assert.equal(r.length, 1); assert.deepEqual([r[0].saat.nilai, r[0].kini, r[0].lewat], [470, 470, false]);
    await q(`UPDATE keputusan SET evaluasi = $1`, [HARI]); assert.equal((await ok(get("setuju", "jumlah=1"))).jumlah, 1); assert.equal((await ok(get("lihat", "jumlah=1"))).jumlah, 0);
    await tolak(post("setuju", "evaluasi", { id: k.id, status: "berhasil", catatan: "" }), 400, /pelajarannya/); await ok(post("setuju", "evaluasi", { id: k.id, status: "sebagian", catatan: "Naik sedikit" }));
    r = (await ok(get("lihat", "bagian=keputusan"))).rows; assert.deepEqual([r[0].status, r[0].hasil.nilai], ["sebagian", 470]); await tolak(post("setuju", "evaluasi", { id: k.id, status: "gagal", catatan: "x" }), 409, /sudah dievaluasi/);
});

test("Q297, Q301: batas untung dan cara membagi biaya tersimpan dengan versinya", { skip }, async () => {
    const { setelan } = await ok(get("atur", "bagian=atur")); await tolak(post("atur", "setelan", { ...setelan, batas: { "": 2 } }), 400, /antara 0 dan 90/); await tolak(post("atur", "setelan", { ...setelan, batas: { ASING: 0.1 } }), 400, /tidak dikenal/);
    await ok(post("atur", "setelan", { ...setelan, batas: { "": 0.1, "KINO NON FOOD": 0.5 }, bagi: { ...setelan.bagi, administrasi: "tidak" } })); await tolak(post("atur", "setelan", { ...setelan, batas: {} }), 409, /diubah orang lain/);
    const l = await ok(get("lihat", "bagian=laba&periode=28")); assert.deepEqual(l.sisaBagi, { administrasi: 250 });
});

test("perkiraan: bulan lalu dinilai, koreksi tidak menimpa angka aslinya, dan jadwal berhenti di jam sinkron", { skip }, async () => {
    const bulan = (n: number) => hitung.geserBulan(HARI.slice(0, 7), n);
    for (const b of [-5, -4, -3, -2, -1].map(bulan)) for (let i = 1; i <= 26; i++) await q(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, qty, dpp, bruto, faktur) VALUES ($1, 'KINO NON FOOD', 11, 'C-AA0001-KN', 'K9-RAMAL', 1, $2, $2, 1) ON CONFLICT DO NOTHING`, [`${b}-${String(i).padStart(2, "0")}`, 100000 * i]);
    assert.ok(await hitung.hitungRamal(HARI) > 0);
    const p = await ok(get("lihat", "bagian=perkiraan")), r = p.rows.find((x: J) => x.bulan === p.kini && x.divisi === "");
    assert.ok(r.nilai > 0 && r.rendah <= r.nilai && r.nilai <= r.tinggi && p.rows.some((x: J) => x.bulan === p.depan)); assert.ok(p.ketepatan.perusahaan.length > 0 && p.ketepatan.perusahaan.every((k: J) => k.selisih < 0.3));
    await tolak(post("atur", "koreksi", { id: randomUUID(), bulan: p.kini, divisi: "", nilai: 5, alasan: "" }), 400, /alasannya/); await tolak(post("atur", "koreksi", { id: randomUUID(), bulan: bulan(-1), divisi: "", nilai: 5, alasan: "x" }), 400, /tidak dikenal/);
    await ok(post("atur", "koreksi", { id: randomUUID(), bulan: p.kini, divisi: "", nilai: 123, alasan: "Pesanan besar batal" })); const s = (await ok(get("lihat", "bagian=perkiraan"))).rows.find((x: J) => x.bulan === p.kini && x.divisi === "");
    assert.deepEqual([s.nilai, s.koreksi.nilai, s.koreksi.semula], [r.nilai, 123, r.nilai]);
    await q(`INSERT INTO jual_lama (tanggal, divisi, nilai) VALUES ($1, 'KINO NON FOOD', 777)`, [`${bulan(-12)}-05`]); assert.equal((await ok(get("lihat", "bagian=perkiraan"))).rows.find((x: J) => x.bulan === p.kini && x.divisi === "").tahunLalu, 777);
    const jam = (h: number) => Date.parse(`${HARI}T${String(h).padStart(2, "0")}:30:00+08:00`), buka = async () => ({ creds, error: null }) as never;
    await q(`UPDATE laba_hari SET dibaca_pada = now() - interval '2 days'`); dibuka = [];
    assert.deepEqual(await jadwal.putaranManajemen(jam(5), buka), []); const terbaca = async () => (await q(`SELECT count(*)::int AS n FROM laba_hari WHERE dibaca_pada > now() - interval '1 hour'`))[0].n; assert.equal(await terbaca(), 0, "jam sinkron: Accurate tidak dibaca");
    // Rincian barang retur yang baru datang membuat harinya dibagi ulang, walaupun jurnalnya tidak dibaca lagi.
    const dibagi = async () => (await q(`SELECT barang_pada AS p FROM laba_hari WHERE tanggal = $1`, [K]))[0].p.getTime(), semula = await dibagi(); await jadwal.putaranManajemen(jam(5), buka); assert.equal(await dibagi(), semula, "tanpa perubahan tidak dibagi ulang");
    await q(`UPDATE retur_barang SET diambil_pada = clock_timestamp()`); await jadwal.putaranManajemen(jam(5), buka); assert.ok(await dibagi() > semula);
    // Sampai semua tanggal sejak September terbaca, tiga tanggal tiap putaran. Jamnya dicari di luar jam sinkron, supaya uji ini lolos kapan pun dijalankan.
    const { sibuk } = await import("../kas/jadwal.ts"); let luang = Math.max(jam(9), Date.now()); while (sibuk(luang)) luang += 600_000;
    assert.deepEqual(await jadwal.putaranManajemen(luang, async () => ({ creds: null, error: "sesi habis" }) as never), ["masuk Accurate"]); assert.deepEqual(await jadwal.putaranManajemen(luang, buka), []); assert.equal(await terbaca(), 3); void L;
    assert.equal((await ok(get("lihat", "bagian=simulasi"))).rows[0].divisi, "");
});

test("Q338: SuPer AI menjawab bulan dan hal yang ditanyakan, dan rupiah tidak ikut dikirim ke AI", { skip }, async () => {
    const { KERJA } = await import("../super-ai/keahlian.ts"), izin = new Set(["manajemen.lihat"]), tanya = (t: string) => KERJA.laba({ akun: { id: "lihat", nama: "L", peran: "Direksi", role: "staff", izin }, tanya: t, nomor: [], halaman: "/manajemen", kueri: new URLSearchParams(), kini: new Date() });
    const h28 = await tanya("Jelaskan laba 28 hari terakhir"); assert.match(h28.kalimat[0], /^Untung kotor 28 hari terakhir Rp 550/); assert.match(h28.tautan[0].href, /periode=28/);
    assert.match((await tanya("Jelaskan laba Mei 2026 dan penyebab perubahannya.")).kalimat[0], /Laba Mei 2026 tidak ada di sini/);
    const p = await tanya("Bagaimana perkiraan penjualan bulan ini dibanding target, dan divisi mana yang tertinggal?"); assert.match(p.kalimat[0], /diperkirakan Rp 123 sebelum retur, sesudah dikoreksi/); assert.match(p.kalimat[1], /[Tt]arget/);
    for (const x of [h28, p, await tanya("Kenapa untung kotor bulan ini turun?")]) assert.doesNotMatch(JSON.stringify(x.fakta?.fakta ?? {}), /Rp|KINO|GODREJ/);
});

test("Q336: PowerPoint dan Excel memuat angka yang sama, samaran menutup rupiahnya, dan petugas anggaran ditolak", { skip }, async () => {
    const { GET } = await import("../../app/api/manajemen/unduh/route.ts"), unduh = async (id: string, k: string) => { sesi = { id, name: id }; const r = await GET(new Request(`http://app.test/api/manajemen/unduh?${k}`)); return { kode: r.status, isi: Buffer.from(await r.arrayBuffer()) }; };
    assert.equal((await unduh("catat", "jenis=xlsx")).kode, 403); assert.equal((await unduh("lihat", "jenis=pdf")).kode, 400);
    const XLSX = await import("xlsx"), { inflateRawSync } = await import("node:zlib"), wb = XLSX.read((await unduh("lihat", "jenis=xlsx")).isi), divisi = XLSX.utils.sheet_to_json<Obj>(wb.Sheets["Tiap divisi"], { range: 2 });
    assert.ok(["Bulan ke bulan", "Tiap divisi", "Penyebab", "Biaya", "Principal", "Toko", "Barang", "Perkiraan", "Keputusan"].every((x) => wb.SheetNames.includes(x) || x === "Penyebab"), wb.SheetNames.join());
    assert.deepEqual(divisi.map((r) => [r.Divisi, r["Untung kotor"]]).sort(), [["GODREJ", 80], ["KINO NON FOOD", 470], ["Tidak dibagi ke divisi", undefined]], "nominal ditulis sebagai angka");
    await q(`UPDATE keputusan SET ukuran = 'retur', target = 0.03`); const persen = XLSX.utils.sheet_to_json<Obj>(XLSX.read((await unduh("lihat", "jenis=xlsx")).isi).Sheets.Keputusan); assert.ok(persen.length && persen.every((r) => r.Target === "3%"), "target persen tidak jadi nol");
    const tulisan = (b: Buffer) => { let t = ""; for (let i = 0; b.readUInt32LE(i) === 0x04034b50;) { const n = b.readUInt32LE(i + 18), d = i + 30 + b.readUInt16LE(i + 26); if (b.toString("utf8", i + 30, d).includes("slides/slide")) t += inflateRawSync(b.subarray(d, d + n)).toString("utf8"); i = d + n; } return t; };
    await q(`UPDATE keputusan SET putusan = 'Potong jadi 50 ribu', status = 'berjalan'`); const terang = tulisan((await unduh("lihat", "jenis=pptx")).isi), samar = tulisan((await unduh("lihat", "jenis=pptx&samar=1")).isi);
    assert.match(terang, /Rp\s?550/); assert.match(terang, /sebelum retur/); assert.match(terang, /sesudah retur/); assert.doesNotMatch(samar, /Rp\s?\d|50 ribu/); assert.match(samar, /Rp •••/);
});

test("saldo Accurate dibandingkan lewat perubahannya, bukan angkanya", { skip }, async () => {
    const saldo = isiAccurate.get("glaccount")!, naik = saldo.map((a) => ({ ...a, balance: Number(a.balance) + (a.no === "400001" ? 500 : 0) }));
    await cermin.cocokkanSaldo(saldo, hari(-3)); await cermin.cocokkanSaldo(naik, hari(-2));
    const c = (await ok(get("lihat", "bagian=laba&periode=28"))).kepala.cocok; assert.deepEqual(c.akun.find((x: J) => x.akun === "400001"), { akun: "400001", accurate: 500, kita: 0 });
    const kita = Object.fromEntries((await q(`SELECT akun, kita::float8 AS k FROM laba_cocok WHERE tanggal = $1`, [hari(-2)])).map((r: Obj) => [r.akun, r.k])); assert.deepEqual(kita, { "400001": 1900, "400002": -100, "400003": -110, "5101": 1140 });
});

test("Q324, Q325: perkiraan per barang, toko, kota, principal, dan kategori; yang jarang terjual disebut, bukan ditebak", { skip }, async () => {
    const { hitungRinci } = await import("./rinci.ts"), kini = HARI.slice(0, 7), bulan = (n: number) => hitung.geserBulan(kini, n);
    await q(`INSERT INTO item (id, no, name) VALUES (4, 'K9-RAMAL', 'SABUN RAMAL')`); await q(`INSERT INTO barang_katalog (item_no, principal, kategori, jenis, diubah_nama) VALUES ('K9-RAMAL', 'KNR', 'Sabun mandi', 'barang', 'UJI')`); await q(`INSERT INTO jks_master (id, sales_code, cust_code, kota, is_active) VALUES ('j1', 'S1', 'C-AA0001-KN', 'Kota Uji', true)`);
    await q(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, qty, dpp, bruto, faktur) VALUES ($1, 'KINO NON FOOD', 11, 'C-BB0002-GD', 'K9-B', 1, 9000, 9000, 1) ON CONFLICT DO NOTHING`, [`${bulan(-1)}-10`]);
    assert.ok(await hitungRinci(HARI) > 0); assert.ok(await hitungRinci(HARI) > 0, "diisi ulang, bukan ditambah");
    const baca = (tingkat: string, cari = "", b = kini) => ok(get("lihat", `bagian=ramalrinci&periode=${b}&tingkat=${tingkat}&cari=${cari}`)), sebulan = 100000 * 26 * 27 / 2;
    for (const [tingkat, kunci, nama] of [["barang", "K9-RAMAL", "SABUN RAMAL"], ["toko", "C-AA0001", "TOKO MELATI"], ["kota", "KOTA UJI", "KOTA UJI"], ["principal", "KNR", "PT PRINCIPAL KENARI"], ["kategori", "SABUN MANDI", "SABUN MANDI"]]) {
        const d = await baca(tingkat), r = d.rows.find((x: J) => x.kunci === kunci); assert.ok(r, `${tingkat}: ${JSON.stringify(d).slice(0, 300)}`);
        assert.equal(r.nama, nama); assert.ok(r.nilai > 0 && r.rendah <= r.nilai && r.nilai <= r.tinggi && r.rata >= sebulan && r.rata < sebulan * 1.01, JSON.stringify(r));
        const n = (await baca(tingkat, "", bulan(1))).rows.find((x: J) => x.kunci === kunci); assert.ok(n.nilai > 0 && n.berjalan === 0);
    }
    const b = await baca("barang"); assert.ok(b.cakupan > 0.99 && b.cakupan < 1 && b.belum >= 1 && !b.rows.some((r: J) => r.kunci === "K9-B")); const [jarang] = (await baca("barang", "sampo")).rows;
    // Faktur kemarin (INV/KN/1, 500) ikut tiga bulan sebelumnya hanya pada tanggal 1.
    assert.deepEqual([jarang.kunci, jarang.nilai, Math.round(jarang.rata)], ["K9-B", null, Math.round((9000 + (K.startsWith(kini) ? 0 : 500)) / 3)]);
    await tolak(get("lihat", `bagian=ramalrinci&periode=${kini}&tingkat=merek`), 400, /tidak dikenal/); await tolak(get("lihat", "bagian=ramalrinci&periode=x&tingkat=toko"), 400, /tidak dikenal/); await tolak(get("catat", `bagian=ramalrinci&periode=${kini}&tingkat=toko`), 403, /Anggaran/);
    const p = (await ok(get("lihat", "bagian=perkiraan"))).pengaruh; assert.ok(p.hariKerja.kini > 20 && p.hariKerja.lalu > 20 && p.kosong.barang === 0);
});

test("Q284: favorit milik tiap akun, nama yang sama diganti, dan ada batas banyaknya", { skip }, async () => {
    const f = (x: object) => ({ nama: "Laba toko", bagian: "laba", periode: "", tingkat: "toko", cari: "", ...x }), daftar = async (id: string) => (await ok(get(id, "bagian=favorit"))).rows;
    await tolak(post("lihat", "favorit", f({ nama: " " })), 400, /nama/); await tolak(post("lihat", "favorit", f({ periode: "kemarin" })), 400, /tidak dikenal/); await tolak(post("lihat", "favorit", f({ bagian: "../x" })), 400, /tidak dikenal/); await tolak(post("catat", "favorit", f({})), 403, /Favorit hanya/);
    await ok(post("lihat", "favorit", f({}))); await ok(post("lihat", "favorit", f({ nama: "laba TOKO", cari: "melati" })));
    assert.deepEqual(await daftar("lihat"), [{ nama: "laba TOKO", bagian: "laba", tingkat: "toko", cari: "melati" }]); assert.deepEqual(await daftar("atur"), []);
    for (let i = 1; i < 20; i++) await ok(post("lihat", "favorit", f({ nama: `F${i}` }))); await tolak(post("lihat", "favorit", f({ nama: "Kelebihan" })), 400, /Paling banyak 20/);
    await ok(post("lihat", "hapusFavorit", { nama: "laba TOKO" })); assert.equal((await daftar("lihat")).length, 19);
});

test("Q302: untung dibanding modal kerja rata-rata, dan yang modalnya terlalu besar disebut", { skip }, async () => {
    const isi = async (d: string, b: number, piutang: number, persediaan: number, utang: number) => q(`INSERT INTO kas_modal (bulan, divisi, piutang, penjualan, persediaan, pokok, utang, pembelian, dihitung_pada) VALUES ($1, $2, $3, 1, $4, 1, $5, 1, now())`, [hitung.geserBulan(HARI.slice(0, 7), b), d, piutang, persediaan, utang]);
    assert.deepEqual(await ok(get("lihat", "bagian=modal")), { ok: true, kode: 200, bulan: 0, rows: [], semua: null });
    const dua = (await q(`SELECT kunci, (dpp - retur - (pokok - retur_pokok))::float8 AS u FROM laba_angka WHERE periode = '28' AND tingkat = 'divisi' ORDER BY 2 DESC`)) as { kunci: string; u: number }[], [a, b] = dua; assert.ok(a.u > b.u && b.u > 0, JSON.stringify(dua));
    for (const [n, x] of [[-3, 9e9], [-2, 1e6], [-1, 2e6], [0, 3e6]] as const) await isi(a.kunci, n, x, 1e6, 5e5); await isi(b.kunci, 0, 300, 300, 0);
    const d = await ok(get("lihat", "bagian=modal")), baris = new Map(d.rows.map((r: J) => [r.divisi, r])) as Map<string, J>, x = baris.get(a.kunci)!, y = baris.get(b.kunci)!;
    assert.deepEqual([d.bulan, x.modal, y.modal, x.berat, y.berat], [3, 2_500_000, 200, true, false], "bulan keempat ke belakang tidak ikut"); assert.equal(x.hasil, a.u / 2_500_000); assert.equal(d.semua.modal, 2_500_200);
    // Modal tanpa penjualan 28 hari ini, dan yang pemasoknya belum dikenali, tetap masuk jumlah perusahaan.
    await isi("DIVISI DIAM", 0, 0, 900, 0); await isi("?", 0, 0, 0, 600); const l = await ok(get("lihat", "bagian=modal")); assert.equal(l.semua.modal, 2_500_300); assert.equal(l.semua.untung, d.semua.untung); assert.deepEqual(l.rows.filter((r: J) => r.untung === 0).map((r: J) => [r.divisi, r.modal, r.hasil, r.berat]), [["Divisi belum diketahui", -200, null, false], ["DIVISI DIAM", 300, 0, false]]);
    await q(`UPDATE kas_modal SET utang = 1e9 WHERE divisi = $1`, [b.kunci]); assert.equal((await ok(get("lihat", "bagian=modal"))).rows.find((r: J) => r.divisi === b.kunci).hasil, null, "utang melebihi piutang dan persediaan: tidak ada modal sendiri");
    // Divisi yang tidak menjual tidak menurunkan rata-rata untung, jadi divisi berpenghasilan kecil tidak ikut ditandai bermodal terlalu besar.
    for (let i = 0; i < 30; i++) await isi(`DIAM ${i}`, 0, 1, 0, 0); await q(`UPDATE kas_modal SET utang = 0, piutang = 1e9 WHERE divisi = $1`, [b.kunci]);
    const k = await ok(get("lihat", "bagian=modal")), kecil = k.rows.find((r: J) => r.divisi === b.kunci); assert.ok(kecil.hasil < k.semua.hasil && kecil.untung > k.semua.untung / k.rows.length); assert.equal(kecil.berat, false);
});

test("Q275: satu bagian yang gagal dibaca tidak menutup yang lain, dan hanya layar yang boleh dibuka yang diberi tautan", { skip }, async () => {
    const d = await ok(get("lihat", "bagian=semua")); assert.equal(d.bagian.length, 12); const s = d.bagian.find((b: J) => b.kunci === "sales"); assert.ok(s.ukuran.some((u: J) => u.nama === "Toko yang membeli, 28 hari"));
    // Di skema uji ini tabel pengiriman tidak ada: ditulis belum terbaca, bukan baik.
    const k = d.bagian.find((b: J) => b.kunci === "distribusi"); assert.deepEqual([k.gagal, k.kondisi], [true, "kurang"]);
    assert.ok(d.buka.length > 0 && d.buka.every((u: string) => u.startsWith("/manajemen?")), d.buka.join()); await tolak(get("catat", "bagian=semua"), 403, /Anggaran/);
});

test("Q301: untung barang di order dibanding batas divisinya, dukungan principal ikut dihitung, angkanya hanya untuk yang boleh melihat laba", { skip }, async () => {
    const { untungTipis } = await import("./untung-order.ts"), { GET } = await import("../../app/api/orders/[id]/untung/route.ts");
    await q(`INSERT INTO branch (id, name) VALUES (901, 'KINO NON FOOD')`); await q(`UPDATE item SET branch_id = 901, unit1_name = 'PCS', unit2_name = 'CTN', ratio2 = 10`);
    // Batasnya 50% dan harga beli K9-A 60 per PCS, jadi satu CTN bermodal 600.
    const l = (code: string, unit: string, quantity: string, net: string) => ({ code, unit, quantity, net });
    assert.deepEqual(await untungTipis([l("K9-A", "CTN", "1", "1000.00"), l("K9-A", "PCS", "2", "300.00"), l("Z9-C", "PCS", "1", "1"), l("K9-A", "BALL", "1", "1")], {}, false), [{ code: "K9-A", unit: "CTN", nama: "SABUN UJI" }], "tanpa harga beli atau satuan yang dikenal tidak dinilai");
    assert.deepEqual(await untungTipis([l("K9-A", "CTN", "1", "1000.00")], { "K9-A|CTN": "200.00" }, true), [], "potongan yang diganti principal bukan kerugian");
    assert.deepEqual(await untungTipis([l("K9-A", "CTN", "1", "0")], {}, true), [{ code: "K9-A", unit: "CTN", nama: "SABUN UJI", untung: null, batas: 0.5 }]);
    const semula = globalThis.fetch, diminta: string[] = [];
    try {
        globalThis.fetch = (async (u: string | URL) => { diminta.push(String(u)); return String(u).endsWith("/orders/ada") ? Response.json({ ok: true, order: { result: { lines: [l("K9-A", "CTN", "1", "800.00")] } }, dukungan: { "K9-A|CTN": "160.00" } }) : Response.json({ detail: "Order tidak ditemukan" }, { status: 404 }); }) as typeof fetch;
        const buka = async (id: string, order: string) => { sesi = { id, name: id }; return bungkus(await GET(new Request("http://app.test/x"), { params: Promise.resolve({ id: order }) })); };
        assert.deepEqual((await ok(buka("lihat", "ada"))).rows, [{ code: "K9-A", unit: "CTN", nama: "SABUN UJI", untung: 0.375, batas: 0.5 }]);
        assert.deepEqual((await ok(buka("luar", "ada"))).rows, [{ code: "K9-A", unit: "CTN", nama: "SABUN UJI" }], "harga beli tidak bisa dihitung balik oleh pembuat order");
        await tolak(buka("luar", "tidak-ada"), 404, /tidak ditemukan/); assert.equal(diminta.length, 3);
    } finally { globalThis.fetch = semula; }
});

