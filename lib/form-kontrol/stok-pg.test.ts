/* Kunjungan Sales (owner 22 Des 2026; 0056) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali-pakai, data rekaan.
 * Membuktikan: daftar barang stok (kebutuhan, harga, promo, item super), simpan stok wajib check-in dan bisa dikoreksi, kondisi toko, cek outlet NKA
 * tidak dihitung "tidak order", permintaan retur + putusan, nomor telepon toko (0096), migrate-pg OK -> SKIP. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["master_barang", "barang_sementara", "sales_profile", "jks_master", "ao_control_daily", "kunjungan_luar_rute", "noo_toko", "toko_koordinat", "customer", "branch", "accurate_employee", "sales_invoice",
    "item", "item_selling_price", "promo_rule", "promo_outlet", "item_super", "tawaran_item_super", "stok_toko_kunjungan", "merchandising_check", "invoice_outbox", "invoice_outbox_event", "sync_state", "sales_return", "retur_barang", "toko_grup", "no_order_reason", "kontrol_audit_log"];
const skema = `uji_stok_${randomUUID().slice(0, 8)}`;
const T = "2026-12-29"; // Selasa
const kunci = (custCode: string) => ({ salesCode: "S-A", custCode, principle: "CUSSONS", date: T });
const berkas = (p: string) => readFile(new URL(p, import.meta.url), "utf8");
let admin: Pool, pool: Pool;
let fk: typeof import("./db.ts"), st: typeof import("./stok-db.ts"), rt: typeof import("./retur-db.ts"), ck: typeof import("./stok-cek-db.ts"), tl: typeof import("./tulis.ts");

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
    for (const f of ["0051_cabang_faktur", "0052_tagih_pembayaran", "0055_item_super_accurate", "0056_kunjungan_stok_retur", "0057_sales_lapangan", "0068_pengiriman_srb", "0069_stok_order", "0075_gudang", "0078_stok_retur_dicek", "0079_riwayat_lama"]) await pool.query(await berkas(`../../db/migrations/${f}.sql`));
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
    try { [fk, st, rt, ck, tl] = [await import("./db.ts"), await import("./stok-db.ts"), await import("./retur-db.ts"), await import("./stok-cek-db.ts"), await import("./tulis.ts")]; } finally { process.chdir(asal); }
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
    const cek = migrations.find((x) => x.nama === "stok dan retur dicek")!;
    assert.equal((await pool.query(cek.sudahAda)).rowCount, 0);
    for (const s of [cek.sql, await berkas("../../db/migrations/0078_stok_retur_dicek.sql")]) await pool.query(s);
    assert.equal((await pool.query(cek.sudahAda)).rowCount, 1);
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
    // Stok jauh di atas pembelian terbanyak sebulan (90 PCS) diperiksa SPV, sekali per jumlah yang dicatat (owner 26 Des 2026).
    assert.deepEqual([sb.maksBulan, await ck.stokPerluDicek(null, T)], [90, []]);
    assert.equal(galat(await simpan([["SB", 240]])), null);
    const [c] = await ck.stokPerluDicek(["S-A"], T), periksa = (p: object) => ck.periksaStok({ id: c.id, hasil: "memang_ada", catatan: "dari grosir lain", oleh: "spv", nama: "SPV", kode: ["S-A"], ...p });
    assert.deepEqual([c.namaBarang, c.diisi, c.terbanyak, await ck.stokPerluDicek(["S-LAIN"], T)], ["SABUN", "10 KRT", "3 KRT 18 PCS", []]);
    assert.equal(galat(await periksa({ kode: ["S-LAIN"] })), "TIDAK_ADA");
    assert.equal(galat(await periksa({ oleh: "u" })), "PEMERIKSA_SAMA");
    assert.equal(galat(await periksa({ catatan: "" })), "CATATAN_KOSONG");
    assert.equal(galat(await periksa({})), null);
    assert.equal(galat(await periksa({})), "SUDAH_DIPERIKSA");
    assert.equal(galat(await simpan([["SB", 240]])), null);
    assert.deepEqual(await ck.stokPerluDicek(null, T), [], "jumlah yang sama tidak diperiksa dua kali");
    assert.equal(galat(await simpan([["SB", 480]])), null);
    assert.equal((await ck.stokPerluDicek(null, T)).length, 1, "jumlah baru diperiksa lagi");
    assert.equal(galat(await simpan([], "menolak")), null);
    assert.deepEqual(await ck.stokPerluDicek(null, T), []);
    assert.deepEqual((({ dicatat, lewat, barang }) => [dicatat, lewat, barang.map((b) => b.stok)])(await st.bacaBarangStok(kunci("C-A1"))), [true, "menolak", [null, null]]);
});

test("PG item super sebelum hasil: penolakan tercatat, yang dipesan = Order, dan Order selesai tanpa halaman order", { skip: pgSkip }, async () => {
    await pool.query(`INSERT INTO item_super (id, principle, channel, sales_code, kode_barang, nama_barang, peringkat, periode, diunggah_oleh) VALUES ('is1', 'CUSSONS', 'GT', '', 'IS', 'ITEM SUPER', 1, 'x', 'u')`);
    await pool.query(`DELETE FROM ao_control_daily WHERE cust_code = 'C-A1'`);
    const c = { petugas: { id: "u1", nama: "SALES A" }, hariIni: T, pemilik: true, menggantikan: false }, k = kunci("C-A1");
    const jawab = (dipesan: boolean) => [{ kodeBarang: "IS", ditawarkan: true, dipesan, alasan: dipesan ? null : "HARGA" }];
    const tawar = (itemSuper: unknown, p: object = {}) => tl.tulisItemSuper({ ...k, itemSuper, ...p }, c);
    const hasil = (status: string, p: object = {}) => tl.tulisStatus({ ...k, status, noOrderReasonCode: status === "not_order" ? "R01" : null, kunjungan: true, ...p }, c);
    const ao = async () => (await pool.query(`SELECT status, order_ref, order_dicatat_pada IS NOT NULL AS selesai, invoice_number FROM ao_control_daily WHERE cust_code = 'C-A1'`)).rows[0];
    const saran = await (await import("./item-super-db.ts")).muatSaranKunjungan({ ...k, tanggal: T });
    assert.deepEqual(saran.wajib.map((w) => w.kodeBarang), ["IS"]);
    assert.equal(galat(await tawar(jawab(true))), "BELUM_CHECKIN");
    await pool.query(`INSERT INTO ao_control_daily (id, sales_code, cust_code, principle, date, period_month, period_year, status, checkin_at, created_at, updated_at) VALUES ('a', 'S-A', 'C-A1', 'CUSSONS', '${T}', 12, 2026, 'not_visited', now(), now(), now())`);
    assert.equal(galat(await tawar([])), "ITEM_SUPER_BELUM_LENGKAP");
    if (saran.riwayatTerbaca) assert.equal(galat(await hasil("not_order")), "ITEM_SUPER_BELUM_LENGKAP");
    assert.equal(galat(await tawar(jawab(true))), null);
    assert.equal(galat(await hasil("not_order")), "ITEM_SUPER_DIPESAN");
    assert.equal(galat(await hasil("ordered")), null);
    assert.deepEqual(await ao(), { status: "ordered", order_ref: "kunjungan", selesai: true, invoice_number: null });
    // Ditolak semua: jawabannya tetap tersimpan, hasilnya boleh tidak order, dan langkah ordernya tidak lagi selesai (rujukannya tetap sebagai riwayat, 0043).
    assert.equal(galat(await tawar(jawab(false))), null);
    assert.equal(galat(await hasil("not_order")), null);
    assert.deepEqual(await ao(), { status: "not_order", order_ref: "kunjungan", selesai: false, invoice_number: null });
    assert.deepEqual((await pool.query(`SELECT kode_barang, dipesan, alasan FROM tawaran_item_super WHERE cust_code = 'C-A1'`)).rows, [{ kode_barang: "IS", dipesan: false, alasan: "HARGA" }]);
    // Kiriman tertunda: barang di luar daftar dilewati, hasilnya tidak menahan. Koreksi Admin (tanpa `kunjungan`) tidak menandai order selesai.
    const telat = await tawar([{ kodeBarang: "LAMA", ditawarkan: true, dipesan: true, alasan: null }], { tertunda: true });
    assert.deepEqual("dilewati" in telat && telat.dilewati, ["LAMA"]);
    assert.equal(galat(await hasil("ordered", { kunjungan: undefined })), null);
    assert.equal((await ao()).selesai, false);
    // Sales di sistem principal: nomor ordernya ikut hasil kunjungan.
    await pool.query(`UPDATE sales_profile SET sumber_order = 'principal'; UPDATE ao_control_daily SET order_ref = NULL WHERE cust_code = 'C-A1'`);
    assert.equal(galat(await hasil("ordered", { tertunda: true, nomorOrderPrincipal: "SO-77" })), null);
    assert.deepEqual(await ao(), { status: "ordered", order_ref: "principal", selesai: true, invoice_number: "SO-77" });
    await pool.query(`UPDATE sales_profile SET sumber_order = 'accapi'`);
    // Toko menolak atau tutup di langkah Stok: tidak ada yang bisa ditawari.
    await pool.query(`DELETE FROM tawaran_item_super; UPDATE ao_control_daily SET stok_lewat = 'menolak' WHERE cust_code = 'C-A1'`);
    assert.equal(galat(await hasil("not_order")), null);
    await pool.query(`DELETE FROM item_super; UPDATE ao_control_daily SET stok_lewat = NULL WHERE cust_code = 'C-A1'`);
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

test("PG retur: langsung diputuskan dari riwayat faktur dan retur toko, tanpa menunggu Admin", { skip: pgSkip }, async () => {
    const f = (id: number, tgl: string, qty: number, x: object = {}) => pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, raw_data) VALUES ($1, $2, $3, 'C-A1-CS', $4)`,
        [id, `INV/2612/${id}`, tgl, JSON.stringify({ detailItem: [{ item: { no: "SP" }, unitPrice: 10, quantity: qty, unitRatio: 1, ...x }] })]);
    await f(21, "10/11/2026", 30, { itemDiscPercent: "4+2.25", itemCashDiscount: 1500, detailNotes: "Program A" }); await f(22, "01/12/2026", 20); await f(23, "02/12/2026", 99, { unitPrice: 0 });
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, raw_data) VALUES (24, 'INV/2601/24', '05/01/2026', 'C-A1-CS', '{"id":24}'), (25, 'INV/2612/25', '05/12/2026', 'C-A1-HZ', '{"detailItem":[{"item":{"no":"SP"},"unitPrice":10,"quantity":500}]}')`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name, branch_name, suspended) VALUES (13, 'C-A1-HZ', 'TOKO A', 'HEINZ', false)`);
    // Seri CS = divisi ini walau kode tokonya divisi lain; seri HZ = divisi lain; SRT tanpa seri divisi ikut kode tokonya.
    await pool.query(`INSERT INTO sales_return (id, number, trans_date, customer_no, total_amount) VALUES (1, 'RJN/2612/CS00001', '03/12/2026', 'C-A1-HZ', 40), (2, 'RJN/2612/HZ00001', '03/12/2026', 'C-A1-CS', 70), (3, 'SRT/2604/00001', '03/04/2026', 'C-A1-CS', 60)`);
    const barang: Record<number, number> = { 1: 4, 3: 6 }, dibaca: string[] = [], ambil = async (jenis: string, id: number) => {
        dibaca.push(`${jenis} ${id}`);
        if (jenis === "retur") await pool.query(`INSERT INTO retur_barang (retur_id, total, barang, keterangan) VALUES ($1, (SELECT total_amount FROM sales_return WHERE id = $1), $2, 'Kemasan rusak')`, [id, JSON.stringify([{ no: "SP", dpp: 1, qty: barang[id], ...(id === 1 ? { disc: "10", ket: "Bocor" } : {}) }])]);
        else await pool.query(`UPDATE sales_invoice SET raw_data = '{"detailItem":[{"item":{"no":"SP"},"unitPrice":10,"quantity":5}]}' WHERE id = $1`, [id]);
    };
    const id1 = randomUUID(), id2 = randomUUID(), isi = { id: id1, kodeBarang: "SP", satuan: "PCS", jumlah: 25, kondisi: "rusak", keterangan: null, batch: null, kedaluwarsa: null, fotoUrl: "/api/uploads/form-kontrol/a.jpg" };
    const ajukan = (p: object, baca: (jenis: "retur" | "faktur", id: number) => Promise<unknown> = ambil) => rt.ajukanRetur({ ...kunci("C-A1"), isi: { ...isi, ...p }, oleh: "u", ambil: baca });
    const baris = async (id: string) => (await rt.daftarRetur(null, kunci("C-A1"))).filter((r) => r.id.startsWith(id)).sort((a, b) => a.id.length - b.id.length);
    const gagal = randomUUID();
    const macet = async () => { throw new Error("Accurate sibuk"); }, sibuk = await ajukan({ id: gagal, jumlah: 1 }, macet);
    assert.equal(galat(sibuk), "RIWAYAT_BELUM_LENGKAP", "retur toko belum terbaca semua: diminta mencoba lagi, bukan ditolak");
    assert.match((sibuk as { galat: { error: string } }).galat.error, /^Riwayat TOKO A belum selesai dibaca dari Accurate, masih 2 dokumen\./);
    assert.equal((await baris(gagal)).length, 0);
    // Diambil 30 + 20 (bonus dan divisi lain tidak ikut), sudah diretur 4 + 6: sisa 40.
    assert.equal(galat(await ajukan({})), null);
    assert.deepEqual(dibaca.sort(), ["retur 1", "retur 3"], "faktur lama tidak dibaca selama barangnya cukup");
    const [a] = await baris(id1);
    assert.deepEqual([a.status, a.jumlahDisetujui, a.diputusOleh, a.fakturAsal, a.hitung!.asal, a.hitung!.sisa], ["disetujui", 25, "sistem", "INV/2612/21", [{ nomor: "INV/2612/21", jumlah: 20 }, { nomor: "INV/2612/22", jumlah: 5 }], 40]);
    // Berikutnya sisa 15; faktur lama (5) baru dibaca karena kurang: boleh 20 dari 24.
    assert.equal(galat(await ajukan({ id: id2, jumlah: 24 }, macet)), "RIWAYAT_BELUM_LENGKAP", "kurang padahal ada faktur yang belum terbaca: belum diputuskan");
    assert.equal(galat(await ajukan({ id: id2, jumlah: 24 })), null);
    assert.equal(dibaca.at(-1), "faktur 24");
    const dua = await baris(id2);
    assert.deepEqual(dua.map((r) => [r.id, r.status, r.jumlah, r.jumlahDisetujui, r.diputusOleh, r.catatanPutusan]), [[id2, "sebagian", 24, 20, "sistem", "Hanya 20 PCS yang bisa diretur, sesuai riwayat pengambilan dan retur TOKO A."]]);
    assert.deepEqual([dua[0].hitung!.diambil, dua[0].hitung!.diretur, dua[0].hitung!.berjalan, dua[0].hitung!.sisa], [55, 10, 25, 20]);
    assert.deepEqual(dua[0].hitung!.faktur.map((f) => [f.nomor, f.jumlah, f.disc ?? null, f.pot ?? null, f.ket ?? null]), [["INV/2601/24", 5, null, null, null], ["INV/2612/21", 30, "4+2.25", 1500, "Program A"], ["INV/2612/22", 20, null, null, null]]);
    assert.deepEqual(dua[0].hitung!.retur, [{ nomor: "SRT/2604/00001", tanggal: "2026-04-03", jumlah: 6, disc: null, pot: null, ket: "Kemasan rusak" }, { nomor: "RJN/2612/CS00001", tanggal: "2026-12-03", jumlah: 4, disc: "10", pot: null, ket: "Bocor; Kemasan rusak" }]);
    assert.equal(galat(await ajukan({ id: id2, jumlah: 24 })), null);
    assert.equal((await baris(id2)).length, 1, "kirim ulang tidak dobel");
    // Sisanya habis: ditolak saat itu juga, dan tidak mengurangi jatah berikutnya.
    const habis = randomUUID();
    assert.equal(galat(await ajukan({ id: habis, jumlah: 1 })), null);
    assert.deepEqual((await baris(habis)).map((r) => [r.status, r.jumlahDisetujui, r.catatanPutusan]), [["ditolak", 0, "Tidak ada yang bisa diretur lagi, sesuai riwayat pengambilan dan retur TOKO A."]]);
    // Sales boleh membatalkan persetujuan sistem; sisanya kembali.
    const batal = (id: string) => rt.putuskanRetur({ id, putusan: "dibatalkan", jumlah: null, catatan: null, fakturAsal: null, oleh: "u", salesCode: ["S-A"] });
    assert.equal(galat(await batal(id2)), null);
    assert.equal(galat(await batal(id2)), "RETUR_SUDAH_DIPUTUS");
    await pool.query(`DELETE FROM retur_kunjungan WHERE id <> $1`, [id1]);
    // Sisa 20. Satu toko tertulis dengan dua bentuk kode dan dikirim bersamaan: yang kedua hanya mendapat sisanya.
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, visit_frequency, is_active, created_at, updated_at) VALUES ('ja2', 'S-A', 'SALES A', 'C-A1-CS', 'TOKO A', 'Selasa', 'all', 'CUSSONS', 4, true, now(), now())`);
    const [x, y] = [randomUUID(), randomUUID()], dari = (cust: string, id: string) => rt.ajukanRetur({ ...kunci(cust), isi: { ...isi, id, jumlah: 15 }, oleh: "u", ambil });
    assert.deepEqual((await Promise.all([dari("C-A1", x), dari("C-A1-CS", y)])).map(galat), [null, null]);
    const setuju = async () => Number((await pool.query(`SELECT coalesce(sum(jumlah_disetujui), 0) n FROM retur_kunjungan WHERE id <> $1`, [id1])).rows[0].n);
    assert.equal(await setuju(), 20, "dua kiriman bersamaan tidak melebihi sisa toko");
    // Yang mana lebih dulu tidak tentu; yang ditolak di bawah harus yang mendapat 15.
    const penuh = String((await pool.query(`SELECT id FROM retur_kunjungan WHERE jumlah_disetujui = 15 AND id <> $1`, [id1])).rows[0].id);
    await pool.query(`DELETE FROM jks_master WHERE id = 'ja2'`);
    // Admin masih bisa menolak persetujuan sistem dengan alasan; sesudah masuk SRB tidak bisa ditarik siapa pun.
    const tolakAdmin = (id: string, catatan: string) => rt.putuskanRetur({ id, putusan: "ditolak", jumlah: 0, catatan, fakturAsal: null, oleh: "adm", salesCode: null });
    assert.equal(galat(await tolakAdmin(penuh, "ya")), "ALASAN_KOSONG");
    assert.equal(galat(await tolakAdmin(penuh, "Barang bukan dari kita")), null);
    assert.equal(galat(await tolakAdmin(penuh, "Barang bukan dari kita")), "RETUR_SUDAH_DIPUTUS");
    // Penolakannya jadi keterangan untuk Admin; ajuan berikutnya tetap diputuskan dari riwayat.
    const z = randomUUID();
    assert.equal(galat(await dari("C-A1", z)), null);
    const [bz] = await baris(z); assert.deepEqual([bz.status, bz.hitung!.ditolak, bz.jumlahDisetujui], ["disetujui", true, 15]);
    const { rows: [srb] } = await pool.query(`INSERT INTO srb (nomor, cust_code, customer_no, toko, principle, sales_code, berlaku_sampai, status, retur_accurate, dibuat_oleh, dibuat_nama) VALUES ('SRB-UJI', 'C-A1', 'C-A1-CS', 'TOKO A', 'CUSSONS', 'S-A', '2027-01-12', 'terbit', NULL, 'adm', 'ADM') RETURNING id`);
    await pool.query(`UPDATE retur_kunjungan SET srb_id = $1 WHERE id = $2`, [srb.id, id1]);
    assert.deepEqual([galat(await batal(id1)), galat(await tolakAdmin(id1, "Barang bukan dari kita"))], ["RETUR_SUDAH_DIPUTUS", "RETUR_SUDAH_DIPUTUS"]);
    // Returnya sudah tercatat di Accurate dan terbaca: dihitung sekali sebagai retur, tidak lagi sebagai permintaan berjalan.
    await pool.query(`DELETE FROM retur_kunjungan WHERE id <> $1`, [id1]);
    const { migrations } = await import("../../scripts/migrate-pg.mjs") as { migrations: { nama: string; sudahAda: string; sql: string }[] };
    const { bacaSisa } = await import("../retur/sisa-db.ts"), hitung = async () => { const h = (await bacaSisa({ customerNo: "C-A1-CS", custCode: "C-A1", principle: "CUSSONS", kodeBarang: "SP", satuan: [{ nama: "PCS", isi: 1 }], minta: 1, kondisi: "rusak" })).hitung; return [h.diretur, h.berjalan, h.sisa]; };
    assert.deepEqual(await hitung(), [10, 25, 20]);
    // SRB ditutup: hanya yang benar-benar diambil dari toko yang mengurangi sisa, bukan jumlah yang disetujui.
    await pool.query(`UPDATE srb SET status = 'selesai', selesai_pada = now() WHERE id = $1`, [srb.id]);
    assert.deepEqual(await hitung(), [10, 0, 45]);
    await pool.query(`INSERT INTO srb_ambil (kiriman, srb_id, retur_id, jumlah, kondisi, foto, oleh, nama, kejadian_pada) VALUES ('k-uji', $1, $2, 7, 'sesuai', '/api/uploads/form-kontrol/x.jpg', 'drv', 'DRV', now())`, [srb.id, id1]);
    assert.deepEqual(await hitung(), [10, 7, 38]);
    for (const [hasil, n, harap] of [["kurang", 5, 7], ["lebih", 9, 9]] as const) {
        await pool.query(`UPDATE srb_ambil SET periksa_hasil = $1, periksa_jumlah = $2, periksa_catatan = 'dihitung ulang', periksa_oleh = 'gdg', periksa_nama = 'GDG', periksa_pada = now()`, [hasil, n]);
        assert.deepEqual(await hitung(), [10, harap, 45 - harap], hasil);
    }
    await pool.query(`INSERT INTO sales_return (id, number, trans_date, customer_no, total_amount) VALUES (4, 'RJN/2612/CS00002', '29/12/2026', 'C-A1-CS', 250)`);
    await pool.query(`INSERT INTO retur_barang (retur_id, total, barang) VALUES (4, 250, '[{"no":"SP","dpp":250,"qty":25}]')`);
    await pool.query(`UPDATE srb SET retur_accurate = 'RJN/2612/CS00002', retur_accurate_pada = now() WHERE id = $1`, [srb.id]);
    assert.deepEqual(await hitung(), [35, 0, 20]);
    // Riwayat sebelum Accurate (0079): ikut pembelian dan returnya, faktur terlama dulu; divisi lain tidak ikut; faktur saldo awal bernomor lama tidak dianggap belum terbaca.
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, raw_data) VALUES (26, 'INV/2510/CS0007', '10/10/2025', 'C-A1-CS', '{"id":26}'), (27, 'INV/2612/CS00027', '10/12/2026', 'C-A1-CS', '{"id":27}')`);
    await pool.query(`INSERT INTO riwayat_lama (cust_code, item_no, principle, faktur, diretur) VALUES ('C-A1', 'SP', 'CUSSONS', '[["INV/1908/AB0001","2019-08-05",40],["INV/2510/CS0007","2025-10-10",10],["INV/2601/24","2026-01-05",99]]', 12), ('C-A1', 'SB', 'HEINZ', '[["INV/1908/AB0002","2019-08-05",7]]', 0)`);
    const bahan = { customerNo: "C-A1-CS", custCode: "C-A1", principle: "CUSSONS", satuan: [{ nama: "PCS", isi: 1 }], minta: 60, kondisi: "rusak" }, h = (await bacaSisa({ ...bahan, kodeBarang: "SP" })).hitung;
    assert.deepEqual([h.diambil, h.diretur, h.sisa, h.lama, h.fakturBelum], [105, 47, 58, { diambil: 50, diretur: 12 }, 1]);
    assert.deepEqual(h.faktur.slice(0, 3).map((f) => [f.nomor, f.dikurangi]), [["INV/1908/AB0001", 40], ["INV/2510/CS0007", 7], ["INV/2601/24", 0]]);
    assert.equal((await bacaSisa({ ...bahan, kodeBarang: "SB" })).hitung.lama, undefined, "retur dikunci per divisi");
    // Permintaan sebelum 28 Des 2026 masih diputus Admin, dan faktur lama yang ada di hitungannya bisa ditunjuk; nomor lain tetap ditolak.
    const minta = randomUUID(), putus = (fakturAsal: string) => rt.putuskanRetur({ id: minta, putusan: "disetujui", jumlah: null, catatan: null, fakturAsal, oleh: "adm", salesCode: null });
    await pool.query(`DELETE FROM sales_invoice WHERE id = 27`);
    assert.equal(galat(await rt.ajukanRetur({ ...kunci("C-A1"), isi: { id: minta, kodeBarang: "SP", satuan: "PCS", jumlah: 60, kondisi: "rusak", keterangan: null, batch: null, kedaluwarsa: null, fotoUrl: "/api/uploads/form-kontrol/a.jpg" }, oleh: "u", ambil: async () => undefined })), null);
    await pool.query(`UPDATE retur_kunjungan SET status = 'diajukan', jumlah_disetujui = NULL, diputus_oleh = NULL, diputus_pada = NULL, catatan_putusan = NULL, faktur_asal = NULL WHERE id = $1`, [minta]);
    assert.equal(galat(await putus("INV/1908/AB0002")), "FAKTUR_ASAL_SALAH", "faktur barang atau divisi lain");
    assert.equal(galat(await putus("INV/1908/AB0001")), null);
    const riwayat = migrations.find((x) => x.nama === "riwayat lama")!;
    for (const s of [riwayat.sql, await berkas("../../db/migrations/0079_riwayat_lama.sql")]) await pool.query(s);
    assert.equal((await pool.query(riwayat.sudahAda)).rowCount, 1);
    // Aplikasi hanya membaca, walau hak bawaan skema memberi semuanya.
    const c = await pool.connect(), peran = `uji_riwayat_${randomUUID().slice(0, 8)}`;
    try {
        await c.query("BEGIN"); await c.query(`CREATE ROLE ${peran} NOLOGIN`); await c.query(`GRANT ALL ON riwayat_lama TO ${peran}`); await c.query(riwayat.sql.replaceAll("accapi_app", peran));
        assert.deepEqual((await c.query(`SELECT p FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p WHERE has_table_privilege($1, 'riwayat_lama', p)`, [peran])).rows, [{ p: "SELECT" }]);
    } finally { await c.query("ROLLBACK"); c.release(); }
    await pool.query("DELETE FROM riwayat_lama"); await pool.query("DELETE FROM sales_invoice WHERE id IN (26, 27)");
    await pool.query(`DELETE FROM srb_ambil`);
    await pool.query(`DELETE FROM retur_kunjungan`);
    await pool.query(`DELETE FROM srb`);
});

test("PG alasan tagihan: ditolak selama Accurate masih menerima order; kiriman antrean ponsel dan yang benar tertahan diterima", { skip: pgSkip }, async () => {
    const batas = (hari: number) => pool.query(`UPDATE customer SET credit_age_limit_enabled = true, credit_age_limit_days = $1 WHERE "customerNo" = 'C-A1-CS'`, [hari]);
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, outstanding) VALUES (31, 'INV/2611/31', to_char(now() - interval '20 days', 'DD/MM/YYYY'), 'C-A1-CS', 1000)`);
    await pool.query(`INSERT INTO no_order_reason (id, reason_code, label, category, sort_order, is_active) VALUES ('r7', 'R07', 'Tagihan OD', 'keuangan', 7, true)`);
    const kirim = (x: object = {}) => tl.tulisStatus({ ...kunci("C-A1"), status: "not_order", isVisited: true, noOrderReasonCode: "R07", ...x }, { petugas: { id: "u", nama: "U" }, hariIni: T, pemilik: true, menggantikan: false });
    const bersih = () => pool.query(`UPDATE ao_control_daily SET no_order_reason_code = NULL, status = 'visited' WHERE cust_code = 'C-A1'`);
    await batas(30);
    assert.equal(galat(await kirim()), "MASIH_BISA_ORDER");
    assert.equal(galat(await kirim({ tertunda: true })), null, "antrean ponsel tidak ditahan");
    await bersih(); await batas(15);
    assert.equal(galat(await kirim()), null, "lewat batas hari Accurate");
    await batas(30);
    assert.equal(galat(await kirim()), null, "yang sudah tersimpan tidak diperiksa ulang");
    await bersih();
    await pool.query(`DELETE FROM sales_invoice WHERE id = 31`);
});

test("PG retur: barang yang belum pernah diambil langsung ditolak; permintaan lama masih diputus Admin sekali", { skip: pgSkip }, async () => {
    const isi = { id: randomUUID(), kodeBarang: "SB", satuan: "KRT", jumlah: 3, kondisi: "rusak", keterangan: null, batch: null, kedaluwarsa: null, fotoUrl: "/api/uploads/form-kontrol/a.jpg" };
    const ajukan = (p: Partial<typeof isi>) => rt.ajukanRetur({ ...kunci("C-A1"), isi: { ...isi, ...p }, oleh: "u", ambil: async () => undefined });
    const lama = (id: string) => pool.query(`UPDATE retur_kunjungan SET status = 'diajukan', jumlah_disetujui = NULL, diputus_oleh = NULL, diputus_pada = NULL, catatan_putusan = NULL, faktur_asal = NULL WHERE id = $1`, [id]);
    assert.equal(galat(await ajukan({ kodeBarang: "TIDAK-ADA" })), "BARANG_TIDAK_ADA");
    assert.equal(galat(await ajukan({ satuan: "DUS" })), "SATUAN_TIDAK_ADA");
    assert.equal(galat(await ajukan({ fotoUrl: "/api/uploads/form-kontrol/b.jpg" })), "FOTO_TIDAK_ADA");
    await pool.query(`DELETE FROM sales_invoice WHERE jumlah_item IS NULL AND raw_data::text NOT LIKE '%detailItem%'`);
    const lain = randomUUID();
    assert.equal(galat(await ajukan({ id: lain, kodeBarang: "IS", satuan: "PCS" })), null);
    assert.deepEqual((await pool.query(`SELECT status s, jumlah_disetujui::float8 n, catatan_putusan c FROM retur_kunjungan WHERE id = $1`, [lain])).rows, [{ s: "ditolak", n: 0, c: "TOKO A belum pernah mengambil barang ini, jadi tidak bisa diretur." }]);
    const putusLain = (catatan: string | null, fakturAsal: string | null) => rt.putuskanRetur({ id: lain, putusan: "disetujui", jumlah: null, catatan, fakturAsal, oleh: "adm", salesCode: null });
    assert.equal(galat(await putusLain("Nota pembelian lama sudah hilang", null)), "RETUR_SUDAH_DIPUTUS", "keputusan otomatis tidak dinaikkan Admin dari sini");
    await lama(lain);
    assert.equal(galat(await putusLain("ok", null)), "FAKTUR_ASAL_KOSONG");
    assert.equal(galat(await putusLain(null, "INV/LAIN/1")), "FAKTUR_ASAL_SALAH");
    assert.equal(galat(await putusLain(null, "INV/2612/1")), null);
    assert.equal((await pool.query(`SELECT faktur_asal f FROM retur_kunjungan WHERE id = $1`, [lain])).rows[0].f, "INV/2612/1");
    await pool.query(`DELETE FROM retur_kunjungan WHERE id = $1`, [lain]);
    assert.equal(galat(await ajukan({})), null);
    assert.equal(galat(await ajukan({})), null);
    assert.equal(galat(await ajukan({ kodeBarang: "SB", satuan: "PCS" })), null); // id sama: baris pertama tetap
    await lama(isi.id);
    const rows = await rt.daftarRetur(["S-A"], kunci("C-A1"));
    assert.deepEqual(rows.map((r) => [r.satuan, r.jumlah, r.status]), [["KRT", 3, "diajukan"]]);
    const putus = (putusan: "sebagian" | "ditolak" | "dibatalkan", jumlah: number | null, catatan: string | null, salesCode: string | null = null) => rt.putuskanRetur({ id: isi.id, putusan, jumlah, catatan, fakturAsal: null, oleh: "adm", salesCode: salesCode === null ? null : [salesCode] });
    assert.equal(galat(await putus("dibatalkan", null, null, "S-LAIN")), "RETUR_TIDAK_ADA");
    assert.equal(galat(await putus("sebagian", 3, null)), "JUMLAH_TIDAK_VALID");
    assert.equal(galat(await putus("ditolak", null, "ya")), "ALASAN_KOSONG");
    assert.equal(galat(await putus("sebagian", 2, null)), "FAKTUR_ASAL_KOSONG");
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

test("PG 0096: migrate-pg menambah awalan dan telepon toko sekali, dan sama dengan berkasnya", { skip: pgSkip }, async () => {
    const { migrations } = await import("../../scripts/migrate-pg.mjs") as { migrations: { nama: string; sudahAda: string; sql: string }[] }, e = migrations.find((x) => x.nama === "awalan nama barang dan telepon toko")!;
    await pool.query("ALTER TABLE master_barang DROP COLUMN IF EXISTS awalan");
    assert.equal((await pool.query(e.sudahAda)).rowCount, 0);
    const ddl = await berkas("../../db/migrations/0096_telepon_toko.sql"), rapi = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").trim();
    assert.equal(rapi(e.sql), rapi(ddl));
    await pool.query(e.sql); await pool.query(ddl);
    assert.equal((await pool.query(e.sudahAda)).rowCount, 1);
    await pool.query(`INSERT INTO master_barang (id, principle_code, principle_name, principle_name_norm, status, revision, revision_hash, created_by, created_at, updated_at) VALUES ('m', 'Z1', 'X', 'X', 'draft', 1, 'h', 'u', now(), now())`);
    const isi = (status: string, nomor: string | null, alasan: string | null) => pool.query(`INSERT INTO toko_telepon (id, kode_toko, cust_code, sales_code, principle, tanggal, status, nomor, alasan, oleh, oleh_nama) VALUES (gen_random_uuid(), 'X', 'X', 'S', 'P', '${T}', $1, $2, $3, 'u', 'U')`, [status, nomor, alasan]);
    for (const [s, n, a] of [["benar", null, null], ["baru", "0812", null], ["belum", null, null], ["belum", "081234567801", "tidak_mau"], ["belum", null, "malas"], ["ganti", "081234567801", "tidak_mau"]] as const) await assert.rejects(isi(s, n, a), /toko_telepon_isi/, `${s} ${n} ${a}`);
    await pool.query("DELETE FROM master_barang");
});

test("PG telepon toko: ditanya sekali per toko, yang belum dapat ditanya lagi, HP Sales tidak berlaku, dan hasil kunjungan menunggu jawabannya", { skip: pgSkip }, async () => {
    const tp = await import("./telepon-db.ts"), c = { petugas: { id: "u1", nama: "SALES A" }, hariIni: T, pemilik: true, menggantikan: false }, k = kunci("C-A1"), id = () => randomUUID();
    const kirim = (o: object, cc: object = c) => tp.tulisTelepon({ ...k, id: id(), ...o }, cc as typeof c), jumlah = async () => (await pool.query("SELECT count(*)::int n FROM toko_telepon")).rows[0].n as number;
    await pool.query("DELETE FROM ao_control_daily"); await pool.query("UPDATE sales_profile SET no_hp = '081234567800'");
    await pool.query("UPDATE customer SET raw_data = to_jsonb($1::text) WHERE id = 11", [JSON.stringify({ mobilePhone: "0812 3456 7801", workPhone: "" })]);
    assert.deepEqual(await tp.teleponToko(k), { nomor: "081234567801", asal: "accurate", sudah: false, belum: null });
    await pool.query("UPDATE sales_profile SET no_hp = '081234567801'");
    assert.deepEqual(await tp.teleponToko(k), { nomor: null, asal: null, sudah: false, belum: null }, "HP Sales yang tercatat di Accurate tidak ditawarkan sebagai nomor toko");
    await pool.query("UPDATE sales_profile SET no_hp = '081234567800'");
    assert.equal(galat(await kirim({ nomor: "081234567801" })), "BELUM_CHECKIN");
    await pool.query(`INSERT INTO ao_control_daily (id, sales_code, cust_code, principle, date, period_month, period_year, status, checkin_at, created_at, updated_at) VALUES ('tp', 'S-A', 'C-A1', 'CUSSONS', '${T}', 12, 2026, 'not_visited', now(), now(), now())`);
    const hasil = (o: object = {}, cc: object = c) => tl.tulisStatus({ ...k, status: "not_order", isVisited: true, noOrderReasonCode: "R01", kunjungan: true, ...o }, cc as typeof c);
    assert.equal(galat(await hasil()), "TELEPON_BELUM_DIJAWAB");
    assert.notEqual(galat(await hasil({ tertunda: true })), "TELEPON_BELUM_DIJAWAB", "kiriman dari antrean ponsel tidak ditahan");
    await pool.query("UPDATE ao_control_daily SET stok_lewat = 'toko_tutup'"); assert.equal(galat(await hasil()), null, "toko tutup tidak ditanya");
    await pool.query("UPDATE ao_control_daily SET stok_lewat = NULL");
    for (const [o, kode] of [[{ nomor: "0812" }, "TELEPON_TIDAK_SAH"], [{ belum: "malas" }, "ALASAN_TIDAK_VALID"], [{ nomor: "0812-3456-7800" }, "TELEPON_SALES"], [{ id: "x", nomor: "081234567801" }, "INPUT_TIDAK_VALID"]] as const) assert.equal(galat(await kirim(o)), kode);
    assert.equal(await jumlah(), 0);
    // Belum dapat nomornya: kunjungan hari ini boleh lanjut, kunjungan berikutnya ditanya lagi.
    assert.deepEqual(await kirim({ belum: "pemilik_tidak_ada" }), { nomor: "081234567801", asal: "accurate", sudah: true, belum: "pemilik_tidak_ada" });
    assert.notEqual(galat(await hasil()), "TELEPON_BELUM_DIJAWAB");
    assert.equal((await tp.teleponToko({ ...k, date: "2027-01-05" })).sudah, false);
    // Kiriman tertunda berisi HP Sales diterima, tetapi tidak pernah menjadi nomor toko.
    assert.equal(galat(await kirim({ nomor: "081234567800", tertunda: true })), null);
    assert.equal((await tp.teleponToko({ ...k, date: "2027-01-05" })).asal, "accurate");
    // Kunci dari ponsel: kiriman ulang tidak mencatat dua kali.
    const sama = id(), n = await jumlah();
    for (let i = 0; i < 2; i++) assert.equal(galat(await kirim({ id: sama, nomor: "0812 3456 7801" })), null);
    assert.equal(await jumlah(), n + 1);
    assert.equal(galat(await kirim({ nomor: "0411 8701234" })), null);
    assert.deepEqual((await pool.query("SELECT status, nomor, kode_toko FROM toko_telepon WHERE nomor IS NOT NULL AND nomor <> '081234567800' ORDER BY pada")).rows, [{ status: "benar", nomor: "081234567801", kode_toko: "C-A1" }, { status: "ganti", nomor: "04118701234", kode_toko: "C-A1" }]);
    // Sales divisi lain di toko yang sama tidak menanyakannya lagi; kiriman lama yang baru sampai tidak menimpa nomor yang lebih baru.
    assert.deepEqual(await tp.teleponToko({ ...k, custCode: "C-A1-HZ", salesCode: "S-LAIN" }), { nomor: "04118701234", asal: "kunjungan", sudah: true, belum: null });
    await kirim({ nomor: "081234567802", waktuPerangkat: `${T}T00:00:00.000Z` }, { ...c, susulan: { diterima: new Date(`${T}T00:05:00.000Z`) } });
    assert.equal((await tp.teleponToko(k)).nomor, "04118701234");
    const daftar = await tp.daftarTelepon(null), a1 = daftar.find((x) => x.kode === "C-A1")!, n1 = daftar.find((x) => x.kode === "C-N1")!;
    assert.deepEqual([a1.nomor, a1.oleh, a1.sama, a1.belum, n1.nomor, n1.belum], ["04118701234", "SALES A", 0, null, null, null]);
    assert.deepEqual([await tp.daftarTelepon([]), (await tp.daftarTelepon(["S-LAIN"])).length, (await tp.daftarTelepon(["S-A"])).length], [[], 0, daftar.length]);
    await pool.query("DELETE FROM ao_control_daily");
});

test("PG telepon toko: toko yang sama dengan kode lain ditawarkan nomornya, dan nomor dari pengajuan toko baru tidak diminta lagi (owner 2 Jan 2027)", { skip: pgSkip }, async () => {
    const tp = await import("./telepon-db.ts");
    await pool.query(`INSERT INTO customer (id, "customerNo", name, alamat, branch_id, branch_name, suspended) VALUES (901, 'C-KA1-CS', 'TOKO KEMBAR {C-KA1}', 'JL. ANGGREK RAYA NO 44 DEPAN MASJID', 1, 'CUSSONS', false),
        (902, 'C-KB1-HZ', 'KEMBAR, TK', 'ANGGREK RAYA NO.44', 2, 'HEINZ', false), (903, 'C-KC1-HZ', 'TK. KEMBAR', 'JL. TERATAI 3', 2, 'HEINZ', false)`);
    const catat = (kode: string, nomor: string) => pool.query(`INSERT INTO toko_telepon (id, kode_toko, cust_code, sales_code, principle, tanggal, status, nomor, oleh, oleh_nama) VALUES (gen_random_uuid(), $1, $1, 'S-LAIN', 'HEINZ', '${T}', 'baru', $2, 'u2', 'SALES B')`, [kode, nomor]);
    assert.equal(await tp.nomorKembaran("C-KA1"), null, "belum ada yang bernomor");
    await catat("C-KC1", "081234567803");
    assert.equal(await tp.nomorKembaran("C-KA1"), null, "nama sama di jalan lain bukan toko yang sama");
    await catat("C-KB1", "081234567804");
    const harap = { kode: "C-KB1", nama: "KEMBAR, TK", alamat: "ANGGREK RAYA NO.44", nomor: "081234567804" };
    assert.deepEqual(await tp.nomorKembaran("C-KA1"), harap); assert.deepEqual(await tp.nomorKembaran("C-KA1-CS"), harap);
    assert.equal((await tp.teleponToko(kunci("C-KA1"))).sudah, false, "hanya ditawarkan, Sales yang memastikan");
    // Titik keduanya berjauhan: alamat yang mirip tidak cukup. Berdekatan: cukup walau alamatnya lain.
    await pool.query("INSERT INTO toko_koordinat (cust_code, lat, lng, diperbarui_oleh) VALUES ('C-KA1', -5.1400, 119.4300, 'u'), ('C-KB1', -5.1500, 119.4300, 'u'), ('C-KC1', -5.1403, 119.4300, 'u')");
    assert.equal((await tp.nomorKembaran("C-KA1"))?.kode, "C-KC1");
    assert.equal(await tp.nomorKembaran("C-TIDAKADA"), null);
    // HP Sales tidak pernah ditawarkan.
    await pool.query("UPDATE sales_profile SET no_hp = '081234567803'"); assert.equal(await tp.nomorKembaran("C-KA1"), null); await pool.query("UPDATE sales_profile SET no_hp = NULL");
    // Toko baru yang sudah terdaftar: nomor dari pengajuannya berlaku di semua divisi; yang masih diproses tidak.
    const noo = (kode: string, status: string, no: string | null) => pool.query(`INSERT INTO noo_toko (id, kode, sales_code, principle, branch_id, tanggal, nama_toko, nama_pemilik, alamat, no_hp, nik, nama_ktp, foto_ktp, foto_toko, lat, lng, akurasi, status, dibuat_oleh, dibuat_oleh_nama, diputuskan_oleh, diputuskan_pada,
            customer_no, customer_id, ditautkan_oleh, ditautkan_pada) VALUES ($1, $1, 'S-LAIN', 'HEINZ', 2, '${T}', 'TOKO BARU', 'PEMILIK', 'JL. A', '081234567805', '7371000000000001', 'X', gen_random_uuid() || '.jpg', gen_random_uuid() || '.jpg', -5, 119, 5, $2, 'u2', 'SALES B', 'spv', now() - interval '1 hour',
            $3::text, CASE WHEN $3::text IS NOT NULL THEN 950 END, CASE WHEN $3::text IS NOT NULL THEN 'adm' END, CASE WHEN $3::text IS NOT NULL THEN now() END)`, [kode, status, no]);
    await noo("NOO-AAAA0001", "disetujui", null); assert.equal((await tp.teleponToko(kunci("C-NB1"))).sudah, false);
    await noo("NOO-AAAA0002", "terdaftar", "C-NB1-HZ");
    assert.deepEqual(await tp.teleponToko(kunci("C-NB1")), { nomor: "081234567805", asal: "kunjungan", sudah: true, belum: null });
    await catat("C-NB1", "081234567806"); assert.equal((await tp.teleponToko(kunci("C-NB1"))).nomor, "081234567806", "nomor dari kunjungan sesudahnya yang berlaku");
    await pool.query("DELETE FROM noo_toko"); await pool.query("DELETE FROM toko_koordinat"); await pool.query("DELETE FROM customer WHERE id IN (901, 902, 903)");
});
