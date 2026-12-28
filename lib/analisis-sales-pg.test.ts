/* Analisis tim, penyebab omzet, hasil promo, tinjauan frekuensi, dan tindakan Sales (P1.4; 0065) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi):
 * skema sekali-pakai, data rekaan. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["sales_profile", "jks_master", "ao_control_daily", "kunjungan_luar_rute", "noo_toko", "toko_koordinat", "customer", "branch", "accurate_employee", "sales_invoice", "sales_return", "user",
    "item", "item_super", "sales_targets", "no_order_reason", "tawaran_item_super", "stok_toko_kunjungan", "merchandising_check", "promo_rule", "principal_order_line", "principal_order_batch"];
const skema = `uji_analisis_${randomUUID().slice(0, 8)}`;
const T = "2026-12-22"; // Selasa; faktur sampai Senin 21 Des = hari kerja ke-18, setara 21 Nov
let admin: Pool, pool: Pool;
let kpi: typeof import("./kpi-sales-db.ts"), an: typeof import("./analisis-sales-db.ts"), td: typeof import("./tindakan-sales-db.ts");

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) if ((await admin.query("SELECT to_regclass($1) r", [`public."${t}"`])).rows[0].r) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
        const w = await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t]);
        for (const { k } of w.rows) if (k !== "id") await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 3 });
    // 0065 dua kali: migrasi harus aman diulang.
    for (const f of ["0051_cabang_faktur", "0052_tagih_pembayaran", "0055_item_super_accurate", "0056_kunjungan_stok_retur", "0057_sales_lapangan", "0061_kamus_kpi", "0062_pusat_barang", "0064_pelanggan_360", "0065_analisis_sales", "0065_analisis_sales"]) await pool.query(await readFile(new URL(`../db/migrations/${f}.sql`, import.meta.url), "utf8"));
    await pool.query(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'CUSSONS', false, false), (2, 'RECKITT', false, false)`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended) VALUES (101, 'S-A', 'SALES A', 1, true, false), (102, 'S-B', 'SALES B', 1, true, false), (103, 'S-C', 'SALES C', 2, true, false)`);
    await pool.query(`INSERT INTO "user" (id, name, email, role) VALUES ('spv', 'SPV X (SPV)', 'spv@contoh.test', 'spv')`);
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, spv_name, accurate_linked, created_at, updated_at) VALUES ('p1', 'u1', 'S-A', 'SALES A', 'SPV X', true, now(), now()),
        ('p2', 'u2', 'S-B', 'SALES B', 'SPV X', true, now(), now()), ('p3', NULL, 'S-C', 'SALES C', 'SPV Y', true, now(), now())`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name, branch_id, branch_name, category_name, suspended) SELECT 10 + n, 'C-A' || n || '-CS', 'TOKO ' || n, 1, 'CUSSONS', 'TT', false FROM generate_series(1, 5) n`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name, branch_id, branch_name, category_name, suspended) SELECT 30 + n, 'C-P' || n || '-RB', 'TOKO P' || n, 2, 'RECKITT', CASE WHEN n = 7 THEN 'MT' ELSE 'TT' END, false FROM generate_series(1, 7) n`);
    await pool.query(`INSERT INTO item (id, no, name) VALUES (1, 'X', 'SABUN X'), (2, 'Y', 'SABUN Y'), (3, 'Z', 'SABUN Z')`);
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, visit_frequency, target_toko, is_active, created_at, updated_at) VALUES
        ('j1', 'S-A', 'SALES A', 'C-A1', 'TOKO 1', 'Selasa', 'all', 'CUSSONS', 1, 5000, true, now(), now()), ('j2', 'S-A', 'SALES A', 'C-A9', 'TOKO 9', 'Rabu', 'all', 'CUSSONS', 4, 1000, true, now(), now())`);
    const jual = (r: [string, string, number, string, string, number, number][]) => pool.query(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ${r.map((x) => `('${x[0]}', '${x[1]}', ${x[2]}, '${x[3]}', '${x[4]}', ${x[5]}, ${x[6]}, 1)`).join(",")}`);
    await jual([["2026-11-10", "CUSSONS", 101, "C-A1-CS", "X", 1000, 10], ["2026-11-10", "CUSSONS", 101, "C-A1-CS", "Y", 500, 5], ["2026-11-10", "CUSSONS", 101, "C-A2-CS", "X", 200, 2], ["2026-11-10", "CUSSONS", 101, "C-A3-CS", "X", 300, 3], ["2026-11-10", "CUSSONS", 102, "C-A4-CS", "X", 400, 4],
        ["2026-11-25", "CUSSONS", 101, "C-A1-CS", "X", 9999, 100], // sesudah hari kerja setara
        ["2026-12-10", "CUSSONS", 101, "C-A1-CS", "X", 1320, 12], ["2026-12-10", "CUSSONS", 101, "C-A1-CS", "Z", 70, 1], ["2026-12-10", "CUSSONS", 101, "C-A5-CS", "X", 90, 1], ["2026-12-10", "CUSSONS", 101, "C-A4-CS", "X", 450, 4],
        ["2026-12-10", "CUSSONS", 102, "C-A3-CS", "X", 310, 3], ["2026-12-11", "CUSSONS", 102, "C-A1-CS", "X", 100, 1]]);
    await jual([1, 2, 3, 4, 5, 6].flatMap((n): [string, string, number, string, string, number, number][] => [["2026-11-05", "RECKITT", 103, `C-P${n}-RB`, "PR1", 100, 1], ["2026-12-05", "RECKITT", 103, `C-P${n}-RB`, "PR1", 150, 1], ["2026-11-05", "RECKITT", 103, `C-P${n}-RB`, "OT1", 100, 1],
        ["2026-12-05", "RECKITT", 103, `C-P${n}-RB`, "OT1", 120, 1], ["2026-11-05", "RECKITT", 103, `C-P${n}-RB`, "PR2", 50, 1], ["2026-12-05", "RECKITT", 103, `C-P${n}-RB`, "PR2", 900, 1]]));
    await jual([["2026-12-05", "RECKITT", 103, "C-P7-RB", "PR1", 99999, 1]]); // MT: di luar program GT
    await pool.query(`INSERT INTO promo_rule (id, principal, surat_program, promo_label, promo_group, item_code, period_start, period_end, active, channel) VALUES (1, 'RECKITT', 'SP-1', 'PROMO SATU', 'SATU', 'PR1', '2026-12-01', '2026-12-31', true, 'GT'),
        (2, 'RECKITT', 'SP-2', 'PROMO DUA', 'DUA', 'PR2', '2026-12-01', '2026-12-31', true, 'GT'), (3, 'RECKITT', 'SP-LAMA', 'PROMO LAMA', 'LAMA', 'PR2', '2026-11-01', '2026-11-30', true, 'GT'),
        (4, 'RECKITT', 'SP-NOTA', 'TINGKAT NOTA', 'NOTA', '', '2026-12-01', '2026-12-31', true, 'GT'), (5, 'RECKITT', 'SP-TAHUN', 'SETAHUN', 'SEMUA', 'PR1', '2026-01-01', '2026-12-31', true, ''), (6, 'RECKITT', 'SP-TAHUN', 'SETAHUN', 'SEMUA', 'OT1', '2026-01-01', '2026-12-31', true, '')`);
    await pool.query(`INSERT INTO omzet_hari_status VALUES ('2026-12-21', 1, 0, 'x', now())`);
    await pool.query(`INSERT INTO sales_return (id, number, trans_date, customer_no, total_amount) VALUES (1, 'RJN/2612/CS00001', '15/12/2026', 'C-A1-CS', 50), (2, 'RJN/2612/RB00002', '15/12/2026', 'C-A1-CS', 999)`);
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, due_date, customer_no, total_amount, outstanding, salesman_id, cabang_faktur) VALUES (1, 'INV/2612/CS1', '10/12/2026', '15/12/2026', 'C-A1-CS', 1000, 100, 101, 'CUSSONS'),
        (2, 'INV/2612/CS2', '10/12/2026', '30/12/2026', 'C-A5-CS', 100, 40, 101, 'CUSSONS'), (3, 'RJN/2612/CS00001', '15/12/2026', '15/12/2026', 'C-A5-CS', 50, 500, 101, 'CUSSONS')`);
    process.env.DATABASE_URL = u.toString();
    kpi = await import("./kpi-sales-db.ts"); an = await import("./analisis-sales-db.ts"); td = await import("./tindakan-sales-db.ts");
});
after(async () => {
    if (!PG_URL) return;
    await (await import("./db.ts")).pool?.end?.();
    await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end();
});
const kode = (r: object) => ("galat" in r ? (r.galat as { kode: string }).kode : "ok");

test("penyebab omzet: delapan sebab berjumlah tepat dengan selisihnya, dan hari sesudah batas setara tidak ikut", { skip: pgSkip }, async () => {
    const k = await kpi.kinerjaSales(["S-A"], T), u = (await an.uraiOmzet(k.baris, k.sampai))!;
    assert.deepEqual([u.kini, u.lalu, u.pembanding, u.hariKe], [1930, 2000, "2026-11-21", 18]);
    assert.deepEqual(Object.fromEntries(u.sebab.map((s) => [s.jenis, s.nilai])), { barang_berhenti: -500, pindah_masuk: 450, pindah_keluar: -300, jumlah: 200, toko_berhenti: -200, harga: 120, toko_baru: 90, barang_baru: 70 });
    assert.equal(u.sebab.reduce((n, s) => n + s.nilai, 0), u.kini - u.lalu);
    assert.deepEqual(u.toko.map((t) => [t.kode, t.kini - t.lalu]), [["C-A3-CS", -300], ["C-A2-CS", -200], ["C-A1-CS", -110], ["C-A5-CS", 90], ["C-A4-CS", 450]]);
    const x = u.barang.find((b) => b.kode === "X")!;
    assert.deepEqual([x.nama, x.harga, x.persenHarga], ["SABUN X", 120, 10]);
    // Dilihat sebagai satu tim, toko yang berpindah antaranggota bukan toko baru atau hilang.
    const tim = await kpi.kinerjaSales(["S-A", "S-B"], T), ut = (await an.uraiOmzet(tim.baris, tim.sampai))!, j = new Set(ut.sebab.map((s) => s.jenis));
    assert.ok(!j.has("pindah_masuk") && !j.has("pindah_keluar"));
    assert.equal(ut.sebab.reduce((n, s) => n + s.nilai, 0), ut.kini - ut.lalu);
    assert.equal(await an.uraiOmzet([], k.sampai), null);
});

test("Sales yang keluar tetap menjadi pembanding tim, notanya tetap terhitung, dan pecahan sen tidak membuat jumlah sebab meleset", { skip: pgSkip }, async () => {
    // S-K1 dan S-K2 satu tim: bulan lalu K1 menjual 100 dan K2 menjual 1.000. K2 keluar; K1 mengambil sebagian tokonya.
    await pool.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended) VALUES (201, 'S-K1', 'SALES K1', 1, true, false), (202, 'S-K2', 'SALES K2', 1, true, true)`);
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, spv_name, accurate_linked, created_at, updated_at) VALUES ('k1', 'uk1', 'S-K1', 'SALES K1', 'SPV K', true, now(), now()), ('k2', NULL, 'S-K2', 'SALES K2', 'SPV K', true, now(), now())`);
    await pool.query(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ('2026-11-10', 'CUSSONS', 201, 'C-K1-CS', 'X', 100.33, 3, 1), ('2026-11-10', 'CUSSONS', 202, 'C-K2-CS', 'X', 1000.33, 7, 1),
        ('2026-12-10', 'CUSSONS', 201, 'C-K1-CS', 'X', 100.77, 4, 1), ('2026-12-10', 'CUSSONS', 201, 'C-K2-CS', 'X', 399.9, 3, 1)`);
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, due_date, customer_no, total_amount, outstanding, salesman_id, cabang_faktur) VALUES (21, 'INV/2611/K2', '10/11/2026', '15/11/2026', 'C-K2-CS', 1100, 700, 202, 'CUSSONS')`);
    try {
        const k = await kpi.kinerjaSales(["S-K1", "S-K2"], T);
        assert.deepEqual([k.baris.map((b) => b.salesCode), k.diam.map((b) => b.salesCode)], [["S-K1"], ["S-K2"]]);
        const u = (await an.uraiOmzet([...k.baris, ...k.diam], k.sampai))!, jenis = new Set(u.sebab.map((s) => s.jenis));
        assert.deepEqual([u.kini, u.lalu], [501, 1101]);
        assert.ok(!jenis.has("pindah_masuk") && !jenis.has("toko_baru"));
        assert.equal(u.sebab.reduce((n, s) => n + s.nilai, 0), u.kini - u.lalu);
        const [s] = (await an.ringkasTim(k, T)).kelompok.filter((g) => g.jenis === "spv");
        assert.deepEqual([s.sales, s.kualitas.sisaNota, s.kualitas.lewatTempo], [1, 700, 700]);
    } finally {
        await pool.query(`DELETE FROM omzet_barang_hari WHERE salesman_id IN (201, 202)`); await pool.query(`DELETE FROM sales_invoice WHERE id = 21`);
        await pool.query(`DELETE FROM sales_profile WHERE id IN ('k1', 'k2')`); await pool.query(`DELETE FROM accurate_employee WHERE id IN (201, 202)`);
    }
});

test("ringkasan tim: toko tidak dihitung dua kali, retur dan nota hanya divisi dan faktur sendiri", { skip: pgSkip }, async () => {
    const k = await kpi.kinerjaSales(["S-A", "S-B"], T), r = await an.ringkasTim(k, T), ambil = (j: string, x = "") => r.kelompok.find((g) => g.jenis === j && g.kunci === x)!;
    const s = ambil("semua");
    assert.deepEqual([s.sales, s.penjualan.value, s.distribusi.ao, s.distribusi.ec], [2, 2340, 4, 5]); // AO per Sales 3 + 2
    assert.deepEqual([s.distribusi.jks, s.distribusi.jksBelum], [2, 1]);
    assert.deepEqual([s.kualitas.retur, s.kualitas.faktur, s.kualitas.sisaNota, s.kualitas.lewatTempo, s.kualitas.sepuluh], [50, 1100, 140, 100, 1]);
    assert.equal(s.aktivitas, null);
    // Target JKS hanya ada di S-A: laju dari S-A saja, S-B dilaporkan belum bertarget, dan perkiraan tidak diberi persen target.
    assert.deepEqual([s.penjualan.target, s.penjualan.tanpaTarget, s.penjualan.proyeksi!.persenTarget], [6000, 1, null]);
    assert.equal(s.penjualan.laju, k.baris.find((b) => b.salesCode === "S-A")!.laju.value);
    assert.deepEqual(ambil("spv", "SPV X").distribusi, s.distribusi);
    assert.deepEqual(ambil("principal", "CUSSONS").kualitas, s.kualitas);
    const semua = await an.ringkasTim(await kpi.kinerjaSales(null, T), T);
    assert.deepEqual(semua.kelompok.filter((g) => g.jenis === "principal").map((g) => g.kunci).sort(), ["CUSSONS", "RECKITT"]);
    assert.deepEqual(await an.ringkasTim(await kpi.kinerjaSales([], T), T).then((x) => x.kelompok), []);
});

test("hasil promo: dibanding barang lain, channel dipatuhi, dan yang tidak bisa dinilai disebut sebabnya", { skip: pgSkip }, async () => {
    const p = await an.hasilPromo((await kpi.kinerjaSales(["S-C"], T)).baris, "2026-12", T), b = (s: string) => p.baris.find((x) => x.surat === s)!;
    assert.deepEqual([b("SP-1").hasil, b("SP-1").persen, b("SP-1").persenLain, b("SP-1").efek, b("SP-1").promo!.toko], ["naik", 50, 20, 25, 6]);
    assert.match(b("SP-2").sebab, /SP-LAMA/);
    assert.match(b("SP-NOTA").sebab, /nilai nota/);
    assert.match(b("SP-TAHUN").sebab, /bulan sebelumnya/);
    assert.equal(b("SP-LAMA"), undefined); // sudah berakhir sebelum bulan ini
    assert.deepEqual((await an.hasilPromo((await kpi.kinerjaSales(["S-A"], T)).baris, "2026-12", T)).baris, []); // principal lain tidak terbaca
});

test("frekuensi: putaran dihitung sejak JKS berubah, ditinjau sekali, dan hanya oleh timnya", { skip: pgSkip }, async () => {
    await pool.query(`INSERT INTO usulan_frekuensi (id, sales_code, cust_code, cust_name, principle, periode, sekarang, usulan, bukti, putusan, diputus_oleh) VALUES ('f1', 'S-A', 'C-A1', 'TOKO 1', 'CUSSONS', '2026-11', 1, 2, '{}', 'disetujui', 'spv'), ('f2', 'S-A', 'C-A9', 'TOKO 9', 'CUSSONS', '2026-11', 4, 2, '{}', 'ditolak', 'spv')`);
    assert.equal(await an.catatFrekuensiDiterapkan("2026-11-20"), 0);
    assert.deepEqual((await an.tinjauanFrekuensi(["S-A"], "2026-12-21")).map((r) => [r.id, r.tahap, r.frekuensiJks]), [["f1", "menunggu_jks", 1]]);
    await pool.query(`UPDATE jks_master SET visit_frequency = 2 WHERE id = 'j1'`);
    assert.deepEqual([await an.catatFrekuensiDiterapkan("2026-11-20"), await an.catatFrekuensiDiterapkan("2026-11-21")], [1, 0]);
    assert.equal((await an.tinjauanFrekuensi(["S-A"], "2026-12-16"))[0].tahap, "berjalan");
    const [r] = await an.tinjauanFrekuensi(["S-A"], "2026-12-21");
    assert.deepEqual([r.tahap, r.sebelum!.nilai, r.sesudah!.nilai, r.penilaian!.saran], ["siap", 1500, 9999 + 1390 + 100, "pertahankan"]);
    assert.deepEqual(await an.tinjauanFrekuensi(["S-B"], "2026-12-21"), []);
    const d = { id: "f1", putusan: "kembalikan", catatan: "", oleh: "spv", kode: ["S-A"], sampai: "2026-12-21" };
    assert.equal(kode(await an.putuskanTinjauan(d)), "ALASAN_KOSONG");
    assert.equal(kode(await an.putuskanTinjauan({ ...d, catatan: "toko tutup", kode: ["S-B"] })), "TIDAK_ADA");
    assert.equal(kode(await an.putuskanTinjauan({ ...d, catatan: "toko tutup", sampai: "2026-12-10" })), "BELUM_WAKTUNYA");
    assert.deepEqual((await Promise.all([an.putuskanTinjauan({ ...d, catatan: "toko tutup" }), an.putuskanTinjauan({ ...d, putusan: "pertahankan" })])).map(kode).filter((x) => x === "ok").length, 1);
    await pool.query(`UPDATE usulan_frekuensi SET tinjau_putusan = 'kembalikan' WHERE id = 'f1'`);
    // Tetap di daftar selama JKS belum dikembalikan, berapa pun lamanya; sesudah dikembalikan hilang 60 hari kemudian.
    await pool.query(`UPDATE usulan_frekuensi SET diputus_pada = now() - interval '130 days', tinjau_pada = now() - interval '90 days' WHERE id = 'f1'`);
    assert.equal((await an.tinjauanFrekuensi(null, "2026-12-21"))[0].tahap, "kembalikan_jks");
    await pool.query(`UPDATE jks_master SET visit_frequency = 1 WHERE id = 'j1'`);
    assert.deepEqual(await an.tinjauanFrekuensi(null, "2026-12-21"), []);
    await pool.query(`UPDATE usulan_frekuensi SET tinjau_pada = now() WHERE id = 'f1'`);
    assert.equal((await an.tinjauanFrekuensi(null, "2026-12-21"))[0].tahap, "selesai");
    // Usulan baru untuk toko yang sama disetujui dan dipakai JKS: permintaan "kembalikan" yang lama tidak hidup lagi.
    await pool.query(`INSERT INTO usulan_frekuensi (id, sales_code, cust_code, cust_name, principle, periode, sekarang, usulan, bukti, putusan, diputus_oleh, diputus_pada) VALUES ('f3', 'S-A', 'C-A1', 'TOKO 1', 'CUSSONS', '2026-12', 1, 2, '{}', 'disetujui', 'spv', now() + interval '1 minute')`);
    await pool.query(`UPDATE jks_master SET visit_frequency = 2 WHERE id = 'j1'`);
    assert.deepEqual((await an.tinjauanFrekuensi(null, "2026-12-21")).map((r) => [r.id, r.tahap]), [["f3", "menunggu_jks"], ["f1", "selesai"]]);
    await pool.query(`UPDATE jks_master SET visit_frequency = 1 WHERE id = 'j1'`);
    assert.equal(await an.fakturTerakhir("2027-01-01"), "2026-12-21"); // awal bulan tanpa hitungan baru tidak dianggap sudah terhitung
});

test("tindakan: satu per temuan, Sales tidak melihat bukti, dilaporkan, ditinjau dengan angka, dan bisa dilanjutkan", { skip: pgSkip }, async () => {
    const spv = { id: "spv", nama: "SPV X (SPV)", scope: { role: "spv", allowedSalesCodes: ["S-A", "S-B"] } }, lain = { id: "spv2", nama: "SPV Y (SPV)", scope: { role: "spv", allowedSalesCodes: ["S-C"] } }, sales = { id: "u1", nama: "SALES A", scope: { role: "salesman", salesCode: "S-A", allowedSalesCodes: ["S-A"] } };
    const d = { salesCode: "S-A", jenis: "tugas", temuan: "kredit", judul: "", isi: "Tagih nota lama dulu", pic: "sales", tenggat: "2026-12-23", tinjauMulai: "2026-12-29" };
    assert.deepEqual([kode(await td.buatTindakan(d, sales, T)), kode(await td.buatTindakan(d, lain, T))], ["FORBIDDEN", "FORBIDDEN"]);
    assert.equal(kode(await td.buatTindakan({ ...d, tenggat: "2026-12-21" }, spv, T)), "TENGGAT_TIDAK_VALID");
    assert.equal(kode(await td.buatTindakan({ ...d, tinjauMulai: "2026-12-22" }, spv, T)), "TINJAUAN_TIDAK_VALID");
    assert.equal(kode(await td.buatTindakan({ ...d, tenggat: "2026-02-30" }, spv, T)), "TANGGAL_TIDAK_VALID");
    assert.equal(kode(await td.buatTindakan({ ...d, temuan: "cakupan" }, spv, T)), "TEMUAN_BERUBAH");
    assert.equal(kode(await td.buatTindakan({ ...d, temuan: "" }, spv, T)), "JUDUL_TIDAK_VALID");
    assert.equal(kode(await td.buatTindakan({ ...d, salesCode: "S-C", temuan: "", judul: "Tugas lain", pic: "sales" }, lain, T)), "PIC_TIDAK_ADA");
    assert.deepEqual((await Promise.all([td.buatTindakan(d, spv, T), td.buatTindakan(d, spv, T)])).map(kode).sort(), ["SUDAH_ADA", "ok"]);
    assert.equal(kode(await td.buatTindakan({ ...d, jenis: "pendampingan", temuan: "", judul: "Dampingi rute Selasa", isi: "Lihat cara menawarkan", pic: "spv", tenggat: "2026-12-29" }, spv, T)), "ok");
    const milik = await td.daftarTindakan(sales, T), tim = await td.daftarTindakan(spv, T), t = tim.find((x) => x.temuan === "kredit")!;
    assert.deepEqual(milik.map((x) => [x.judul, x.bukti, x.angkaAwal, x.bolehLapor, x.bolehTinjau]), [["Tertahan nota", "", null, true, false], ["Dampingi rute Selasa", "", null, false, false]]);
    assert.deepEqual([t.bukti, t.angkaAwal!.ukuran!.nilai, t.picNama], ["1 toko punya nota lewat jatuh tempo.", 1, "SALES A"]);
    assert.deepEqual(await td.daftarTindakan(lain, T), []);
    assert.deepEqual([await td.jumlahTindakan(sales, T), await td.jumlahTindakan(spv, T), await td.jumlahTindakan(sales, "2026-12-21")], [1, 0, 0]);
    const a = { catatan: "Sudah dibayar pemilik toko", tenggat: "", tinjauMulai: "" };
    assert.equal(kode(await td.ubahTindakan(t.id, { ...a, aksi: "lapor" }, lain, T)), "TIDAK_ADA");
    assert.equal(kode(await td.ubahTindakan(t.id, { ...a, aksi: "berhasil" }, spv, T)), "STATUS_BERUBAH");
    assert.equal(kode(await td.ubahTindakan(t.id, { ...a, aksi: "lapor", catatan: "ok" }, sales, T)), "CATATAN_TIDAK_VALID");
    assert.equal(kode(await td.ubahTindakan(t.id, { ...a, aksi: "lapor" }, sales, T)), "ok");
    assert.equal(kode(await td.ubahTindakan(t.id, { ...a, aksi: "berhasil" }, sales, T)), "FORBIDDEN");
    assert.equal(await td.jumlahTindakan(spv, T), 1);
    assert.equal(kode(await td.ubahTindakan(t.id, { ...a, aksi: "lanjutkan" }, spv, T)), "TENGGAT_TIDAK_VALID");
    assert.equal(kode(await td.ubahTindakan(t.id, { ...a, aksi: "lanjutkan", catatan: "Masih tercatat menunggak", tenggat: "2026-12-26", tinjauMulai: "2026-12-30" }, spv, T)), "ok");
    const ulang = (await td.daftarTindakan(spv, T)).find((x) => x.id === t.id)!;
    assert.deepEqual([ulang.status, ulang.putaran, ulang.hasil, ulang.riwayat[0].hasil, ulang.tenggat], ["terbuka", 2, null, a.catatan, "2026-12-26"]);
    await td.ubahTindakan(t.id, { ...a, aksi: "lapor" }, sales, T);
    await pool.query(`UPDATE sales_invoice SET outstanding = 0 WHERE id = 1`);
    assert.equal(kode(await td.potretTindakan(t.id, sales, T)), "TIDAK_ADA");
    const p = await td.potretTindakan(t.id, spv, T);
    assert.ok("angka" in p); assert.deepEqual([p.angka!.ukuran!.nilai, p.banding], [0, "membaik"]);
    const dampingi = tim.find((x) => x.jenis === "pendampingan")!;
    assert.equal(kode(await td.ubahTindakan(dampingi.id, { ...a, aksi: "lapor", catatan: "Belum menawarkan item super" }, spv, T)), "ok");
    assert.deepEqual((await td.daftarTindakan(sales, T)).filter((x) => x.id === dampingi.id).map((x) => [x.status, x.hasil, x.hasilNama]), [["dikerjakan", null, null]]);
    await pool.query(`UPDATE tindakan_sales SET temuan = 'konversi', judul = 'Kunjungan jarang jadi order' WHERE id = '${dampingi.id}'`);
    assert.equal((await td.daftarTindakan(sales, T)).find((x) => x.id === dampingi.id)!.judul, "Pendampingan lapangan");
    // Dua atasan memutus bersamaan: tepat satu yang tersimpan.
    assert.deepEqual((await Promise.all([td.ubahTindakan(t.id, { ...a, aksi: "berhasil", catatan: "" }, spv, T), td.ubahTindakan(t.id, { ...a, aksi: "belum_berhasil" }, spv, T)])).map(kode).sort(), ["STATUS_BERUBAH", "ok"]);
    const tutup = (await td.daftarTindakan(spv, T)).find((x) => x.id === t.id)!;
    assert.deepEqual([tutup.status, tutup.banding, tutup.ditinjauNama], ["selesai", "membaik", "SPV X"]);
    // Temuan yang sama boleh diberi tindakan lagi sesudah yang lama ditutup; status akhir tanpa putusan ditolak basis data.
    await pool.query(`UPDATE sales_invoice SET outstanding = 100 WHERE id = 1`);
    assert.equal(kode(await td.buatTindakan(d, spv, T)), "ok");
    await assert.rejects(pool.query(`UPDATE tindakan_sales SET status = 'selesai' WHERE status = 'terbuka'`));
});
