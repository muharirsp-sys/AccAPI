/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) Profil Principal. SKEMA SEKALI-PAKAI (LIKE public.* + 0062, 0069, 0075, 0077, 0080, 0081; DROP di akhir), route ASLI, sesi Better Auth dipalsukan, Accurate tidak dipanggil.
 * Yang dijaga: angka principal sama dengan salinan Accurate dan tidak menghitung hari ini, harga beli dan utang tidak pernah terkirim ke akun tanpa izin angka, untung menunggu klaim selesai dibaca,
 * slide internal tidak ikut ke berkas rapat tanpa izin, dan kesepakatan yang sudah dikonfirmasi tidak bisa diubah isinya. */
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
const skema = `uji_profil_${randomUUID().slice(0, 8)}`;
const TABEL = ["user", "user_group", "group_permission", "branch", "item", "customer", "kontrol_audit_log", "sync_state", "app_setting", "omzet_barang_hari", "omzet_hari_status", "sales_invoice", "sales_return", "retur_barang", "principal", "principal_variant", "principal_alias", "principal_log", "principal_mapping",
    "off_batch", "off_batch_item", "off_payment", "off_refund", "off_potong_tagihan", "jks_master", "promo_rule", "promo_letter_approval", "claim_workflow", "claim_tax_review", "kasus", "kasus_bantuan", "kasus_petugas"];
type Obj = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- jawaban rute dibaca longgar di uji
type J = { kode: number; error?: string } & Record<string, any>;
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/profil-principal/route.ts"), unduh: typeof import("../../app/api/profil-principal/rapat/route.ts"), hitung: typeof import("./hitung.ts");
let sesi: { id: string; name: string } | null = null;
const fetchAsli = globalThis.fetch;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const hari = (n: number) => { const d = new Date(`${HARI}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dmy = (t: string) => t.split("-").reverse().join("/");
const sebagai = (id: string) => { sesi = { id, name: id.toUpperCase() }; };
const bungkus = async (r: Response): Promise<J> => ({ ...await r.json(), kode: r.status });
const get = async (id: string, kueri: string) => { sebagai(id); return bungkus(await rute.GET(new Request(`http://app.test/api/profil-principal?${kueri}`))); };
const post = async (id: string, aksi: string, b: object = {}) => { sebagai(id); return bungkus(await rute.POST(new Request("http://app.test/api/profil-principal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ aksi, ...b }) }))); };
const ok = async (p: Promise<J>) => { const r = await p; assert.equal(r.kode, 200, r.error); return r; };
const tolak = async (p: Promise<J>, kode: number, pesan: RegExp) => { const r = await p; assert.equal(r.kode, kode, JSON.stringify(r).slice(0, 300)); assert.match(r.error ?? "", pesan); };
const jual = (t: string, toko: string, barang: string, dpp: number, qty: number, bruto = dpp) => q(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur, bruto) VALUES ($1, 'DIVISI A', 1, $2, $3, $4, $5, 1, $6)`, [t, toko, barang, dpp, qty, bruto]);
let urut = 0;
const lpb = (t: string, pemasok: string, barang: string, jumlah: number, harga: number | null) => q(`INSERT INTO gudang_lpb (lpb_id, baris_id, nomor, tanggal, pemasok, gudang, item_no, nama, jumlah, harga, dibaca_pada, berubah_pada) VALUES ($1, 1, $2, $3, $4, 'GD01', $5, $5, $6, $7, now(), now())`, [++urut, `LPB/${urut}`, t, pemasok, barang, jumlah, harga]);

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
    for (const n of ["0062_pusat_barang", "0069_stok_order", "0075_gudang", "0077_pembelian", "0080_kas_bank", "0081_dana_principal"]) await pool.query(await readFile(new URL(`../../db/migrations/${n}.sql`, import.meta.url), "utf8"));
    for (const [id, ...izin] of [["lihat", "profil_principal.lihat"], ["angka", "profil_principal.angka"], ["catat", "profil_principal.catat"], ["finance", "profil_principal.atur"], ["dana", "profil_principal.lihat", "dana.lihat"], ["luar", "gudang.lihat"]]) {
        await q(`INSERT INTO "user" (id, name, email, role) VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff')`, [id]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [id]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [id, k]);
    }
    for (const [id, code, nama, awalan] of [["p1", "KNR", "PT PRINCIPAL KENARI", "K9"], ["p2", "MLT", "PT PRINCIPAL MELATI", "M9"], ["p3", "SPI", "PT PRINCIPAL SEPI", "S9"], ["p4", "HNT", "PT PRINCIPAL HENTI", "H9"]]) {
        await q(`INSERT INTO principal (id, code, name, is_active) VALUES ($1, $2, $3, $1 <> 'p3')`, [id, code, nama]);
        await q(`INSERT INTO principal_alias (id, alias_norm, principal_id, variant_key, alias_asli, jenis, sumber) VALUES ($1, lower($2), $3, NULL, $2, 'kode_master_barang', 'uji')`, [randomUUID(), awalan, id]);
    }
    for (const [i, no, stok] of [[1, "K90001", 500], [2, "K90002", 0], [3, "M90001", 40], [4, "ZZ0001", 7], [5, "H90001", 12]] as const) await q(`INSERT INTO item (id, no, name, quantity) VALUES ($1, $2, $3, $4)`, [i, no, `BARANG ${no}`, stok]);
    // Kenari: 28 hari terakhir 3 juta dari dua toko (satu toko memakai dua kode divisi), tiga rentang sebelumnya masing-masing 2 juta.
    await jual(hari(-1), "C-AAA001-DA", "K90001", 1_000_000, 100, 1_250_000); await jual(hari(-5), "C-AAA001-DB", "K90001", 1_000_000, 100); await jual(hari(-28), "C-BBB002-DA", "K90001", 1_000_000, 100);
    for (const n of [40, 70, 100]) await jual(hari(-n), "C-CCC003-DA", "K90001", 2_000_000, 200);
    await jual(hari(0), "C-AAA001-DA", "K90001", 77_000_000, 7700);
    for (const n of [40, 70]) await jual(hari(-n), "C-CCC003-DA", "H90001", 9_876_000, 10); // Henti: tidak terjual lagi sejak 40 hari yang lalu.
    await jual(hari(-2), "C-AAA001-DA", "M90001", 500_000, 50); await jual(hari(-2), "C-AAA001-DA", "ZZ0001", 250_000, 10);
    await lpb(hari(-90), "PT PRINCIPAL KENARI", "K90001", 1000, 6543); await lpb(hari(-10), "PT PRINCIPAL KENARI", "K90001", 300, 7123); await lpb(hari(-9), "PT PRINCIPAL KENARI", "K90001", 5, null); await lpb(hari(-12), "PT PRINCIPAL MELATI", "ZZ0001", 20, 9000);
    await q(`INSERT INTO gudang_stok (gudang, item_no, jumlah, dibaca_pada) VALUES ('BS', 'K90001', 100, now()), ('KANVAS', 'K90001', -30, now())`);
    await q(`INSERT INTO sales_return (id, number, trans_date, total_amount) VALUES (1, 'R/1', $1, 111000), (2, 'R/2', $1, 555000)`, [dmy(hari(-3))]);
    await q(`INSERT INTO retur_barang (retur_id, total, barang, diambil_pada) VALUES (1, 111000, $1, now()), (2, 999, $1, now())`, [JSON.stringify([{ no: "K90001", dpp: 100_000, qty: 10 }])]);
    await q(`INSERT INTO kas_utang (id, nomor, tanggal, jatuh_tempo, pemasok, nilai, sisa, dibaca_pada) VALUES (1, 'LPB/U1', $1, $2, 'PT PRINCIPAL KENARI', 4321987, 4321987, now()), (2, 'LPB/U2', $1, $3, 'PT PRINCIPAL KENARI', 88, 1234567, now()), (3, 'PRT.U3', $1, $3, 'PT PRINCIPAL KENARI', 0, -234567, now()), (4, 'PRT.U4', $4, $4, 'PT PRINCIPAL KENARI', 0, -876543, now())`, [hari(-30), hari(5), hari(-3), hari(-120)]);
    await q(`INSERT INTO kas_bayar (id, nomor, tanggal, akun, nilai, pemasok, dibaca_pada) VALUES (71, 'PP.71', $1, '110106', 6789012, 'PT PRINCIPAL KENARI', now())`, [hari(-4)]);
    await q(`INSERT INTO dana_baris (jenis, dokumen_id, urut, nomor, tanggal, pihak, faktur, akun, nilai, ket, principal, dibaca_pada) VALUES ('beli', 71, 1, 'PP.71', $1, 'PT PRINCIPAL KENARI', '', '110507', 345678, 'KLAIM', 'KNR', now()), ('toko', 5, 1, 'KW.5', $1, 'TOKO', 'INV-1', '110512', 222333, '', 'KNR', now())`, [hari(-4)]);
    await q(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, kota, principle, is_active, target_toko, created_at, updated_at) VALUES ('j1', 'S1', 'SALES', 'C-AAA001-DA', 'TOKO A', 'Palopo', 'PRINCIPAL KENARI', true, 6000000, now(), now())`);
    Object.assign(process.env, { DATABASE_URL: w.toString(), NODE_ENV: "development" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, role: "staff", email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    globalThis.fetch = (async () => { throw new Error("uji tidak boleh keluar"); }) as typeof fetch;
    process.chdir(mkdtempSync(path.join(os.tmpdir(), "uji-profil-")));
    [rute, unduh, hitung] = [await import("../../app/api/profil-principal/route.ts"), await import("../../app/api/profil-principal/rapat/route.ts"), await import("./hitung.ts")];
});
after(async () => { if (!PG_URL) return; globalThis.fetch = fetchAsli; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });

test("sebelum pernah dihitung layarnya menyebut belum ada, bukan nol", { skip }, async () => {
    const d = await ok(get("lihat", "bagian=daftar"));
    assert.equal(d.sampai, null);
    await tolak(get("luar", "bagian=daftar"), 403, /belum diberi izin/);
});

test("angka principal: sampai kemarin, satu toko sekali, harga beli terakhir, retur yang rinciannya cocok", { skip }, async () => {
    await hitung.hitungPrincipal(hari(-1)); await hitung.hitungPrincipal(hari(-1));
    const [a] = await q(`SELECT dpp::float8 AS dpp, bruto::float8 AS bruto, pokok::float8 AS pokok, toko, barang, retur::float8 AS retur, pembelian::float8 AS beli FROM principal_angka WHERE principal = 'KNR' AND periode = '28h'`);
    assert.deepEqual(a, { dpp: 3_000_000, bruto: 3_250_000, pokok: 300 * 7123, toko: 2, barang: 1, retur: 100_000, beli: 300 * 7123 });
    assert.deepEqual((await q(`SELECT periode, dpp::float8 AS dpp FROM principal_angka WHERE principal = 'KNR' AND periode IN ('28h-1', '28h-2', '28h-3', '1h', '1h-1') ORDER BY 1`)).map((x: Obj) => [x.periode, x.dpp]), [["1h", 1_000_000], ["1h-1", 0], ["28h-1", 2_000_000], ["28h-2", 2_000_000], ["28h-3", 2_000_000]]);
    assert.deepEqual(await q(`SELECT principal, stok::float8 AS stok, harga::float8 AS harga, toko28, toko_berhenti AS henti, retur90::float8 AS retur FROM principal_barang WHERE item_no = 'K90001'`), [{ principal: "KNR", stok: 600, harga: 7123, toko28: 2, henti: 1, retur: 100_000 }], "stok semua gudang; gudang yang minus dihitung nol");
    assert.equal((await q(`SELECT principal FROM principal_barang WHERE item_no = 'ZZ0001'`))[0].principal, "MLT", "barang tanpa awalan memakai pemasok LPB-nya");
    assert.equal((await q(`SELECT count(*)::int AS n FROM principal_barang WHERE item_no = 'K90002'`))[0].n, 0, "barang tanpa stok, penjualan, dan LPB tidak ikut");
});

/** Harga beli, utang, pembayaran, dan klaim yang tidak boleh terbaca akun tanpa izin angka. */
const RAHASIA = [/7\.?123(?!\d)/, /4\.?321\.?987/, /1\.?234\.?567/, /6\.?789\.?012/, /345\.?678/, /222\.?333/, /2\.?136\.?900/, /4\.?273\.?800/, /234\.?567/, /876\.?543/];
test("harga beli, utang, klaim, dan untung hanya terkirim ke akun yang boleh melihat angka", { skip }, async () => {
    const bagian = ["bagian=daftar", "bagian=profil&code=KNR", "bagian=banding", "bagian=rapat&code=KNR", "bagian=ringkasan&jabatan=owner&jangka=bulan", "bagian=ringkasan&jabatan=finance&jangka=hari", "bagian=ringkasan&jabatan=claim&jangka=minggu", "bagian=ringkasan&jabatan=beli&jangka=bulan"];
    const teks = async (id: string) => { const h: string[] = []; for (const b of bagian) h.push(JSON.stringify(await ok(get(id, b)))); return h; };
    const [biasa, izin] = [await teks("lihat"), (await teks("angka")).join("")];
    for (const [i, t] of biasa.entries()) for (const r of RAHASIA) assert.ok(!r.test(t), `${bagian[i]} memuat ${r}`);
    for (const r of RAHASIA.slice(0, 7)) assert.match(izin, r, "akun berizin melihatnya");
    const p = (await ok(get("lihat", "bagian=profil&code=KNR"))).profil;
    assert.deepEqual([p.untung, p.biaya, p.negosiasi.length, p.sehat.some((s: Obj) => s.kode === "untung")], [null, null, 0, false]);
    assert.equal(p.bagian.length, 12);
    for (const b of p.bagian) assert.ok(b.isi.length || b.tabel.length || b.catatan.length, `bagian ${b.kode} kosong tanpa penjelasan`);
    const o = await ok(get("lihat", "bagian=ringkasan&jabatan=owner&jangka=bulan"));
    assert.deepEqual(o.tertutup.sort(), ["keuntungan", "utang"]);
    await tolak(get("lihat", "bagian=atur"), 403, /keuntungan/);
    // Akun Dana Marketing melihat nilai klaim, tetapi tetap tidak melihat harga beli dan utang.
    const d = JSON.stringify(await ok(get("dana", "bagian=profil&code=KNR")));
    assert.match(d, /345\.678/); for (const r of RAHASIA.slice(0, 4)) assert.ok(!r.test(d), String(r));
});

test("untung menunggu klaim selesai dibaca, lalu untung bersih menunggu pengesahan Finance", { skip }, async () => {
    const profil = async () => (await ok(get("angka", "bagian=profil&code=KNR"))).profil;
    assert.deepEqual([(await profil()).untung.diganti, (await profil()).sehat.find((s: Obj) => s.kode === "untung").nilai], [null, "belum"]);
    await q(`INSERT INTO dana_baca (jenis, kunci, dibaca_pada) SELECT 'toko', d::date::text, now() FROM generate_series($1::date - 112, $1::date - 1, interval '1 day') d UNION ALL SELECT 'beli', '71', now()`, [HARI]);
    const u = (await profil()).untung;
    assert.equal(u.diganti, 345_678); assert.equal(u.bersih, null);
    assert.ok(Math.abs(u.kotor - 2_900_000 * (1 - 7123 / 10_000)) < 1);
    await tolak(post("angka", "biaya", { distribusi: 2, simpan: 1, dasar: "Laporan Nov", versi: "" }), 403, /Kepala Finance/);
    await tolak(post("finance", "biaya", { distribusi: 200, simpan: 1, dasar: "x", versi: "" }), 400, /0 dan 100/);
    await ok(post("finance", "biaya", { distribusi: 2, simpan: 1, dasar: "Laporan Nov", versi: "" }));
    await tolak(post("finance", "biaya", { distribusi: 3, simpan: 1, dasar: "Laporan Nov", versi: "" }), 409, /baru saja diubah/);
    const v = (await profil()).untung;
    assert.ok(Math.abs(v.bersih - (v.kotor + 345_678 - 60_000 - 600 * 7123 * 0.01 * 28 / 30)) < 1);
});

test("target JKS, wilayah, dan perbandingan memakai toko dan principal yang benar", { skip }, async () => {
    const b = await ok(get("lihat", "bagian=banding")), k = b.rows.find((x: Obj) => x.code === "KNR");
    assert.deepEqual([k.dpp28, k.toko, k.untung, k.modal], [3_000_000, 2, null, null]);
    // Retur ke principal yang belum dipotongkan mengurangi utangnya, dan disebut tersendiri.
    const keuangan = (await ok(get("angka", "bagian=profil&code=KNR"))).profil.bagian.find((x: Obj) => x.kode === "keuangan"), uang = Object.fromEntries(keuangan.isi.map((x: Obj) => [x.label, x.nilai]));
    assert.deepEqual([uang["Utang belum dibayar"], uang["Retur yang belum dipotongkan"], (await ok(get("angka", "bagian=banding"))).rows.find((x: Obj) => x.code === "KNR").modal], ["Rp 5.556.554", "Rp 234.567", 600 * 7123 - 5_556_554 + 234_567]);
    assert.ok(keuangan.catatan.some((x: string) => /1 retur Rp 876\.543 belum dipotongkan lebih dari 90 hari dan tidak dihitung/.test(x)));
    assert.deepEqual(b.wilayah.map((w: J) => [w.wilayah, w.nilai.KNR ?? 0]), [["PALOPO", 2_000_000], ["Belum ada di JKS", 1_000_000]], "toko dengan kode divisi lain tetap satu kota");
    const j = (await ok(get("lihat", "bagian=profil&code=KNR"))).profil.bagian.find((x: Obj) => x.kode === "penjualan").isi.find((x: Obj) => x.label === "Target JKS");
    assert.equal(j.nilai, "Rp 6.000.000");
    await tolak(get("lihat", "bagian=profil&code=TIADA"), 404, /tidak ditemukan/);
});

test("principal yang berhenti terjual tampil nol, bukan angka 28 hari yang lama", { skip }, async () => {
    const [d, b] = [await ok(get("lihat", "bagian=daftar")), await ok(get("lihat", "bagian=banding"))], x = d.rows.find((r: Obj) => r.code === "HNT"), y = b.rows.find((r: Obj) => r.code === "HNT"), n = (k: string) => x.sehat.find((s: Obj) => s.kode === k).nilai;
    assert.deepEqual([x.dpp28, x.toko, x.tumbuh, x.hariStok, n("pertumbuhan"), n("stok")], [0, 0, -1, null, "buruk", "buruk"]);
    assert.deepEqual([y.dpp28, y.tumbuh, y.retur], [0, -1, null]);
    const p = (await ok(get("lihat", "bagian=profil&code=HNT"))).profil;
    assert.equal(p.bagian.find((z: Obj) => z.kode === "penjualan").isi[0].nilai, "Rp 0");
    assert.equal(d.rows.find((r: Obj) => r.code === "MLT").tumbuh, null, "satu rentang saja belum bisa dibandingkan");
});

test("retur yang belum terbaca tidak ditulis Rp 0, dan keterbatasan data kita tidak ikut ke slide principal", { skip }, async () => {
    // Satu dari dua retur belum terbaca. Kenari punya nilai retur, Melati tidak.
    const isi = async (code: string) => (await ok(get("angka", `bagian=profil&code=${code}`))).profil, r = (p: J) => p.bagian.find((x: Obj) => x.kode === "retur").isi[0].nilai;
    assert.deepEqual([r(await isi("KNR")), r(await isi("MLT"))], ["Rp 100.000", "Belum terbaca"]);
    assert.ok((await isi("KNR")).untung.belum.some((x: string) => /Baru 50% retur/.test(x)));
    const { slide } = await ok(get("angka", "bagian=rapat&code=KNR"));
    assert.doesNotMatch(JSON.stringify(slide.filter((s: Obj) => !s.internal)), /rincian barangnya terbaca|belum punya harga beli|barang 0|dan 0 barang/);
});

test("nama dan bukti sumber dana hanya tampil untuk akun yang boleh melihat dana", { skip }, async () => {
    await q(`INSERT INTO dana_sumber (id, principal, nama, jenis, mulai, berakhir, bukti, dibuat_nama, dibuat_pada, diubah_nama, diubah_pada) VALUES ($1, 'KNR', 'DANA RAHASIA', 'tunai', $2, $3, 'BUKTI-771', 'DANA', now(), 'DANA', now())`, [randomUUID(), hari(-10), hari(60)]);
    const teks = async (id: string) => JSON.stringify(await ok(get(id, "bagian=profil&code=KNR")));
    assert.doesNotMatch(await teks("lihat"), /DANA RAHASIA|BUKTI-771/);
    for (const id of ["dana", "angka"]) assert.match(await teks(id), /DANA RAHASIA/, id);
    // Keadaan dananya pun tidak: hampir berakhir hanya disebut kepada yang boleh melihat dana.
    const [dekat, mutasi] = [randomUUID(), randomUUID()];
    await q(`INSERT INTO dana_sumber (id, principal, nama, jenis, mulai, berakhir, bukti, dibuat_nama, dibuat_pada, diubah_nama, diubah_pada) VALUES ($1, 'KNR', 'DANA DEKAT', 'tunai', $2, $3, 'BUKTI-772', 'DANA', now(), 'DANA', now())`, [dekat, hari(-10), hari(9)]);
    await q(`INSERT INTO dana_mutasi (id, sumber_id, jenis, tanggal, nilai, bukti, keterangan, oleh_id, oleh_nama, pada) VALUES ($1, $2, 'masuk', $3, 5000000, 'TRF', '', 'dana', 'DANA', now())`, [mutasi, dekat, hari(-5)]);
    for (const [id, tampil] of [["lihat", false], ["dana", true], ["angka", true]] as const) for (const bagian of ["profil&code=KNR", "daftar"]) assert.equal(/Dana Marketing hampir berakhir/.test(JSON.stringify(await ok(get(id, `bagian=${bagian}`)))), tampil, `${id} ${bagian}`);
    await q(`DELETE FROM dana_mutasi WHERE id = $1`, [mutasi]); await q(`DELETE FROM dana_sumber WHERE id = $1`, [dekat]);
});

test("Q254: berkas rapat tidak memuat hal internal kecuali dipilih akun yang berizin", { skip }, async () => {
    const slide = async (id: string) => (await ok(get(id, "bagian=rapat&code=KNR"))).slide as { kode: string; internal: boolean }[];
    assert.ok((await slide("lihat")).every((s) => !s.internal));
    const semua = await slide("angka");
    assert.deepEqual(semua.filter((s) => s.internal).map((s) => s.kode).filter((x) => x !== "kondisi"), ["untung", "keuangan", "nego"]);
    const luar = JSON.stringify(semua.filter((s) => !s.internal));
    for (const r of RAHASIA.slice(0, 4)) assert.ok(!r.test(luar), `slide untuk principal memuat ${r}`);
    assert.doesNotMatch(luar, /untung kotor|margin/i);
    const minta = async (id: string, kode: string) => { sebagai(id); return unduh.GET(new Request(`http://app.test/api/profil-principal/rapat?code=KNR&slide=${kode}`)); };
    assert.equal((await minta("lihat", "untung,keuangan,nego")).status, 400, "slide internal tidak bisa diminta tanpa izin");
    const r = await minta("angka", "ringkas,target");
    assert.equal(r.status, 200); assert.match(r.headers.get("Content-Disposition") ?? "", /Rapat-KNR-\d{4}-\d\d-\d\d\.pptx/);
    assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 2).toString(), "PK");
});

test("Q256: catatan rapat menjadi janji, dikonfirmasi, diingatkan, dan ditandai selesai", { skip }, async () => {
    const notulen = `Principal akan mengirim daftar harga sebelum ${dmy(hari(3))}\nKita menyiapkan data stok`;
    const usul = (await ok(post("catat", "susun", { principal: "KNR", tanggal: hari(-1), notulen }))).janji;
    assert.deepEqual(usul.map((x: Obj) => [x.pihak, x.batas]), [["principal", hari(3)], ["kita", null]]);
    assert.equal((await q(`SELECT count(*)::int AS n FROM principal_kesepakatan`))[0].n, 0, "usulan belum disimpan");
    const id = randomUUID(), janji = usul.map((x: Obj) => ({ ...x, id: randomUUID() })), isi = { id, principal: "KNR", jenis: "rapat", judul: "Rapat awal tahun", tanggal: hari(-1), peserta: "", notulen, janji };
    await tolak(post("lihat", "kesepakatan", isi), 403, /petugas/);
    const s = await ok(post("catat", "kesepakatan", isi));
    assert.equal((await ok(get("lihat", "jumlah=1"))).jumlah, 0, "draf belum diingatkan");
    await tolak(post("catat", "putus", { id, putusan: "berlaku", versi: "2020-01-01T00:00:00.000Z" }), 409, /baru saja diubah/);
    const k = await ok(post("catat", "putus", { id, putusan: "berlaku", versi: s.versi }));
    await tolak(post("catat", "kesepakatan", { ...isi, judul: "Diganti", versi: k.versi }), 409, /tidak bisa diubah/);
    assert.deepEqual([(await ok(get("lihat", "jumlah=1"))).jumlah, (await ok(get("lihat", "bagian=daftar"))).janji[0].isi], [1, usul[0].isi]);
    const t = await ok(post("catat", "janji", { id, janjiId: janji[0].id, selesai: true, versi: k.versi }));
    assert.equal((await ok(get("lihat", "jumlah=1"))).jumlah, 0);
    const [r] = (await ok(get("lihat", "bagian=kesepakatan"))).rows;
    assert.deepEqual([r.terbuka, r.lewat, r.janji[0].selesaiNama, r.konfirmasiNama], [1, 0, "CATAT", "CATAT"]);
    // Lebih dari sepuluh janji: slide memuat sepuluh dan menyebut jumlah aslinya.
    const banyak = Array.from({ length: 12 }, (_, i) => ({ ...janji[0], id: randomUUID(), isi: `Principal akan mengirim data ${i + 1}` })), lain = { ...isi, id: randomUUID(), judul: "Rapat panjang", janji: banyak }, l = await ok(post("catat", "kesepakatan", lain)), m = await ok(post("catat", "putus", { id: lain.id, putusan: "berlaku", versi: l.versi }));
    const slide = (await ok(get("lihat", "bagian=rapat&code=KNR"))).slide.find((x: Obj) => x.kode === "janji");
    assert.deepEqual([slide.tabel.baris.length, slide.catatan, slide.tabel.semua], [10, "Yang tampil 10 dari 13.", undefined]);
    await ok(post("catat", "putus", { id: lain.id, putusan: "batal", alasan: "Selesai diuji", versi: m.versi }));
    await tolak(post("catat", "putus", { id, putusan: "batal", alasan: "", versi: t.versi }), 400, /alasan/);
    await ok(post("catat", "putus", { id, putusan: "batal", alasan: "Diganti rapat baru", versi: t.versi }));
});
