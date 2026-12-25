/* Kunjungan Sales (owner 22 Des 2026; 0056) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali-pakai, data rekaan.
 * Membuktikan: daftar barang stok (kebutuhan, harga, promo, item super), simpan stok wajib check-in dan bisa dikoreksi, kondisi toko, cek outlet NKA
 * tidak dihitung "tidak order", permintaan retur + putusan, migrate-pg OK -> SKIP. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["barang_sementara", "sales_profile", "jks_master", "ao_control_daily", "kunjungan_luar_rute", "noo_toko", "toko_koordinat", "customer", "branch", "accurate_employee", "sales_invoice",
    "item", "item_selling_price", "promo_rule", "promo_outlet", "item_super", "stok_toko_kunjungan", "merchandising_check", "invoice_outbox", "invoice_outbox_event", "sync_state"];
const skema = `uji_stok_${randomUUID().slice(0, 8)}`;
const T = "2026-12-29"; // Selasa
const kunci = (custCode: string) => ({ salesCode: "S-A", custCode, principle: "CUSSONS", date: T });
const berkas = (p: string) => readFile(new URL(p, import.meta.url), "utf8");
let admin: Pool, pool: Pool;
let fk: typeof import("./db.ts"), st: typeof import("./stok-db.ts"), rt: typeof import("./retur-db.ts");

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) if ((await admin.query("SELECT to_regclass($1) r", [`public.${t}`])).rows[0].r) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
        if (["customer", "accurate_employee", "item", "sales_invoice", "branch"].includes(t)) {
            const w = await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t]);
            for (const { k } of w.rows) if (k !== "id") await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`);
        }
    }
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    for (const f of ["0051_cabang_faktur", "0052_tagih_pembayaran", "0055_item_super_accurate", "0056_kunjungan_stok_retur", "0057_sales_lapangan", "0068_pengiriman_srb", "0069_stok_order", "0075_gudang"]) await pool.query(await berkas(`../../db/migrations/${f}.sql`));
    await pool.query(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'CUSSONS', false, false)`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name, category_name, branch_id, branch_name, suspended, price_category_id, price_category_name) VALUES
        (11, 'C-A1-CS', 'TOKO A', 'TT', 1, 'CUSSONS', false, 5, 'GT'), (12, 'C-N1-CS', 'TOKO N', 'NKA', 1, 'CUSSONS', false, 5, 'GT')`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended) VALUES (101, 'S-A', 'SALES A', 1, true, false)`);
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, principle, branch, accurate_linked, created_at, updated_at) VALUES ('p1', 'u1', 'S-A', 'SALES A', 'CUSSONS', 'CUSSONS', true, now(), now())`);
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, visit_frequency, is_active, created_at, updated_at) VALUES
        ('ja', 'S-A', 'SALES A', 'C-A1', 'TOKO A', 'Selasa', 'all', 'CUSSONS', 4, true, now(), now()), ('jn', 'S-A', 'SALES A', 'C-N1', 'TOKO N', 'Selasa', 'all', 'CUSSONS', 4, true, now(), now())`);
    await pool.query(`INSERT INTO item (id, no, name, suspended, quantity, unit1_name, unit2_name, ratio2) VALUES (1, 'SB', 'SABUN', false, 480, 'PCS', 'KRT', 24), (2, 'SP', 'SAMPO', false, 100, 'PCS', NULL, NULL),
        (3, 'IS', 'ITEM SUPER', false, 100, 'PCS', NULL, NULL)`);
    await pool.query(`INSERT INTO item_selling_price (item_no, item_id, price_category_id, unit_name, branch_id, branch_name, price, effective_date) VALUES ('SB', 1, 5, 'KRT', 1, 'CUSSONS', 48000, '2026-01-01')`);
    await pool.query(`INSERT INTO omzet_hari_status VALUES ('2026-12-28', 1, 0, 'x', now())`);
    await pool.query(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES
        ('2026-10-01', 'CUSSONS', 101, 'C-A1-CS', 'SB', 100, 90, 1), ('2026-12-01', 'CUSSONS', 101, 'C-A1-CS', 'SB', 100, 90, 1), ('2026-10-01', 'CUSSONS', 101, 'C-A1-CS', 'SP', 10, 9, 1),
        ('2026-10-01', 'CUSSONS', 101, 'C-N1-CS', 'SB', 10, 24, 1)`);
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, raw_data) VALUES (1, 'INV/2612/1', '01/12/2026', 'C-A1-CS', '{"detailItem":[{"item":{"no":"SB"}}]}')`);
    const aturan = (cust: string, label: string) => pool.query(`INSERT INTO promo_rule (principal, item_code, promo_group_id, promo_group, promo_label, customer_code, trigger_qty, trigger_unit, benefit_type, benefit_value) VALUES
        ('CUSSONS', 'SB', $2, $2, $2, $1, 48, 'PCS', 'DISC_PCT', '5')`, [cust, label]);
    await aturan("C-A1", "PROMO A"); await aturan("C-ZZ", "PROMO LAIN");
    process.env.DATABASE_URL = u.toString();
    const kerja = await mkdtemp(path.join(tmpdir(), "stok-pg-"));
    await mkdir(path.join(kerja, "data", "uploads", "form-kontrol"), { recursive: true });
    await writeFile(path.join(kerja, "data", "uploads", "form-kontrol", "a.jpg"), "x");
    const asal = process.cwd();
    process.chdir(kerja); // UPLOAD_DIR dihitung saat modul dimuat
    try { [fk, st, rt] = [await import("./db.ts"), await import("./stok-db.ts"), await import("./retur-db.ts")]; } finally { process.chdir(asal); }
});

after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool.end().catch(() => undefined);
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});
const galat = (h: object) => ("galat" in h ? (h.galat as { kode: string }).kode : null);

test("PG 0056: jalan ulang aman dan entri migrate-pg SKIP", { skip: pgSkip }, async () => {
    await pool.query(await berkas("../../db/migrations/0056_kunjungan_stok_retur.sql"));
    const { migrations } = await import("../../scripts/migrate-pg.mjs") as { migrations: { nama: string; sudahAda: string; sql: string }[] };
    const e = migrations.find((x) => x.nama === "kunjungan stok dan retur")!;
    assert.equal((await pool.query(e.sudahAda)).rowCount, 1);
    // 0068 (SRB) menunjuk tabel ini, jadi dilepas dulu dan dipasang lagi sesudahnya.
    await pool.query("DROP TABLE srb_ambil");
    await pool.query("DROP TABLE retur_kunjungan");
    assert.equal((await pool.query(e.sudahAda)).rowCount, 0);
    await pool.query(e.sql);
    assert.equal((await pool.query(e.sudahAda)).rowCount, 1);
    await pool.query(await berkas("../../db/migrations/0068_pengiriman_srb.sql"));
    await assert.rejects(pool.query(`INSERT INTO retur_kunjungan (id, sales_code, cust_code, cust_name, principle, tanggal, kode_barang, nama_barang, satuan, jumlah, kondisi, foto_url, dibuat_oleh, status)
        VALUES ('x', 'S-A', 'C-A1', 'A', 'CUSSONS', '${T}', 'SB', 'SABUN', 'PCS', 1, 'rusak', 'f', 'u', 'disetujui')`), /retur_kunjungan_putusan/);
});

test("PG stok: daftar barang, wajib check-in, koreksi menggantikan isian lama", { skip: pgSkip }, async () => {
    const besok = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await pool.query(`INSERT INTO stok_so (so_id, baris_id, so_no, tanggal, item_no, sisa) VALUES (1, 1, 'SO.1', $1, 'SB', 72)`, [besok]);
    const d = await st.bacaBarangStok(kunci("C-A1"));
    assert.equal(d.siap, true);
    const sb = d.barang.find((b) => b.kode === "SB")!; assert.equal(sb.stokGudang, 480 - 72, "yang ditawarkan = sisa sesudah order berjalan"); assert.match(d.peringatan!, /belum/, "order yang tidak terbaca disebut");
    assert.deepEqual([d.barang.map((b) => b.kode), sb.utama, sb.satuan.map((s) => s.nama), sb.harga, sb.terakhirBeli, sb.stok], [["SB", "SP"], true, ["PCS", "KRT"], 2000, "2026-12-01", null]);
    assert.ok(Math.abs(sb.harian - 2) < 0.05, String(sb.harian));   // 180 pcs / 90 hari
    assert.ok(sb.tanda.includes("promo"));
    assert.deepEqual(d.program.map((p) => [p.nama, p.ambang]), [["PROMO A", 48]]); // promo pelanggan lain tidak ikut
    assert.equal(d.berikutnya.hari, 7);

    const simpan = (isi: [string, number][], lewat: string | null = null) => st.simpanStokKunjungan({ ...kunci("C-A1"), isi: new Map(isi), lewat, oleh: "u" });
    assert.equal(galat(await simpan([["SB", 5]])), "BELUM_CHECKIN");
    await pool.query(`INSERT INTO ao_control_daily (id, sales_code, cust_code, principle, date, period_month, period_year, status, checkin_at, created_at, updated_at) VALUES
        ('a', 'S-A', 'C-A1', 'CUSSONS', '${T}', 12, 2026, 'not_visited', now(), now(), now()), ('n', 'S-A', 'C-N1', 'CUSSONS', '${T}', 12, 2026, 'not_visited', now(), now(), now())`);
    assert.equal(galat(await simpan([["ASING", 5]])), "BARANG_BERUBAH");
    assert.equal(galat(await simpan([["SB", 5], ["SP", 0]])), null);
    assert.deepEqual((await st.bacaBarangStok(kunci("C-A1"))).barang.map((b) => b.stok), [5, 0]);
    assert.equal(galat(await simpan([["SB", 7]])), null);
    const k = await st.bacaBarangStok(kunci("C-A1"));
    assert.deepEqual([k.dicatat, k.barang.map((b) => b.stok)], [true, [7, null]]);
    const [r] = (await pool.query(`SELECT harga_satuan::float8 h, saran::float8 s FROM stok_toko_kunjungan WHERE kode_barang = 'SB'`)).rows;
    assert.equal(r.h, 2000);
    assert.ok(r.s >= 14, String(r.s));
    assert.equal(galat(await simpan([], "menolak")), null);
    assert.deepEqual((({ dicatat, lewat, barang }) => [dicatat, lewat, barang.map((b) => b.stok)])(await st.bacaBarangStok(kunci("C-A1"))), [true, "menolak", [null, null]]);
});

test("PG kondisi toko dan cek outlet: cek outlet bukan tidak order; kondisi tidak menonaktifkan pelanggan", { skip: pgSkip }, async () => {
    const dasar = { status: "not_order" as const, createdBy: "u" };
    assert.equal(galat(await fk.upsertAoControl({ ...kunci("C-A1"), ...dasar, noOrderReasonCode: "R01", kondisi: { kode: "pindah", catatan: "pindah blok" } })), null);
    assert.equal(galat(await fk.upsertAoControl({ ...kunci("C-N1"), ...dasar, cekOutlet: [{ butir: "display", hasil: "perlu_tindakan", catatan: "rak kosong", fotoUrl: null }] })), null);
    const v = await fk.getVisitDetail("S-A", "C-N1", "CUSSONS", T);
    assert.deepEqual([v!.nka, v!.cekOutlet?.[0].butir], [true, "display"]);
    assert.equal((await fk.getVisitDetail("S-A", "C-A1", "CUSSONS", T))!.nka, false);
    const t = await rt.tindakLanjutToko(["S-A"], T);
    assert.deepEqual([t.toko.map((x) => [x.custCode, x.kondisi, x.custName]), t.outlet.map((x) => x.custCode)], [[["C-A1", "pindah", "TOKO A"]], ["C-N1"]]);
    assert.deepEqual(await rt.tindakLanjutToko(["S-LAIN"], T), { toko: [], outlet: [] });
    assert.equal((await pool.query(`SELECT suspended FROM customer WHERE id = 11`)).rows[0].suspended, false);
    // Tanpa `kondisi` (klien lama) = tidak diubah; tanpa cek outlet = kembali penawaran biasa.
    await fk.upsertAoControl({ ...kunci("C-A1"), ...dasar, noOrderReasonCode: "R01" });
    await fk.upsertAoControl({ ...kunci("C-N1"), ...dasar, noOrderReasonCode: "R01" });
    assert.deepEqual((await pool.query(`SELECT cust_code c, kondisi_toko k, tujuan t FROM ao_control_daily ORDER BY 1`)).rows, [{ c: "C-A1", k: "pindah", t: null }, { c: "C-N1", k: null, t: null }]);
});

test("PG retur: barang yang belum tercatat dibeli ditelusuri Admin, kirim ulang tidak dobel, putusan sekali", { skip: pgSkip }, async () => {
    const isi = { id: randomUUID(), kodeBarang: "SB", satuan: "KRT", jumlah: 3, kondisi: "rusak", keterangan: null, batch: null, kedaluwarsa: null, fotoUrl: "/api/uploads/form-kontrol/a.jpg" };
    const ajukan = (p: Partial<typeof isi>) => rt.ajukanRetur({ ...kunci("C-A1"), isi: { ...isi, ...p }, oleh: "u" });
    assert.equal(galat(await ajukan({ kodeBarang: "TIDAK-ADA" })), "BARANG_TIDAK_ADA");
    const lain = randomUUID(), putusLain = (catatan: string | null, fakturAsal: string | null) => rt.putuskanRetur({ id: lain, putusan: "disetujui", jumlah: null, catatan, fakturAsal, oleh: "adm", salesCode: null });
    assert.equal(galat(await ajukan({ id: lain, kodeBarang: "IS", satuan: "PCS" })), null);
    assert.equal(galat(await putusLain("ok", null)), "FAKTUR_ASAL_KOSONG");
    assert.equal(galat(await putusLain(null, "INV/LAIN/1")), "FAKTUR_ASAL_SALAH");
    assert.equal(galat(await putusLain(null, "INV/2612/1")), null);
    assert.equal((await pool.query(`SELECT faktur_asal f FROM retur_kunjungan WHERE id = $1`, [lain])).rows[0].f, "INV/2612/1");
    await pool.query(`DELETE FROM retur_kunjungan WHERE id = $1`, [lain]);
    assert.equal(galat(await ajukan({ satuan: "DUS" })), "SATUAN_TIDAK_ADA");
    assert.equal(galat(await ajukan({ fotoUrl: "/api/uploads/form-kontrol/b.jpg" })), "FOTO_TIDAK_ADA");
    assert.equal(galat(await ajukan({})), null);
    assert.equal(galat(await ajukan({})), null);
    assert.equal(galat(await ajukan({ kodeBarang: "SB", satuan: "PCS" })), null); // id sama: baris pertama tetap
    const rows = await rt.daftarRetur(["S-A"], kunci("C-A1"));
    assert.deepEqual(rows.map((r) => [r.satuan, r.jumlah, r.kandidatFaktur, r.status]), [["KRT", 3, ["INV/2612/1"], "diajukan"]]);
    const putus = (putusan: "sebagian" | "ditolak" | "dibatalkan", jumlah: number | null, catatan: string | null, salesCode: string | null = null) => rt.putuskanRetur({ id: isi.id, putusan, jumlah, catatan, fakturAsal: null, oleh: "adm", salesCode: salesCode === null ? null : [salesCode] });
    assert.equal(galat(await putus("dibatalkan", null, null, "S-LAIN")), "RETUR_TIDAK_ADA");
    assert.equal(galat(await putus("sebagian", 3, null)), "JUMLAH_TIDAK_VALID");
    assert.equal(galat(await putus("ditolak", null, "ya")), "ALASAN_KOSONG");
    assert.equal(galat(await putus("sebagian", 2, null)), "FAKTUR_ASAL_KOSONG", "ada calon faktur tetap harus dipilih atau diberi alasan");
    assert.equal(galat(await putus("sebagian", 2, "Nota pembelian lama sudah hilang")), null);
    assert.equal(galat(await putus("ditolak", null, "tidak jadi")), "RETUR_SUDAH_DIPUTUS");
    assert.deepEqual((await rt.daftarRetur(null, undefined, T)).map((r) => [r.status, r.jumlahDisetujui]), [["sebagian", 2]]);
    assert.deepEqual(await rt.daftarRetur([], undefined, T), []);
});

test("susunTinjauan: kondisi sementara tampil sesudah dua kali, hilang saat kunjungan terakhir normal", { skip: pgSkip }, () => {
    const b = (tanggal: string, kondisi: string | null) => ({ salesCode: "S", salesName: "S", custCode: "C", custName: "C", principle: "P", tanggal, kondisi, catatan: null });
    assert.equal(rt.susunTinjauan([b("2026-12-22", "tutup_sementara")]).length, 0);
    assert.equal(rt.susunTinjauan([b("2026-12-22", "tutup_sementara"), b("2026-12-15", "tutup_sementara")])[0].kali, 2);
    assert.equal(rt.susunTinjauan([b("2026-12-22", null), b("2026-12-15", "tutup_permanen")]).length, 0);
    assert.equal(rt.susunTinjauan([b("2026-12-22", "tutup_permanen")]).length, 1);
});
