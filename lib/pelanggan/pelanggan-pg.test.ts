/* Pelanggan 360 (P1.6; 0064) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): skema sekali-pakai, data rekaan. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["keluhan", "user", "branch", "customer", "accurate_employee", "sales_profile", "jks_master", "omzet_barang_hari", "omzet_hari_status", "item", "item_super", "promo_rule", "sales_invoice", "sales_return", "ao_control_daily", "no_order_reason",
    "invoice_outbox", "peluang_jual", "barang_katalog", "barang_relasi", "kontrol_audit_log"];
const skema = `uji_pelanggan_${randomUUID().slice(0, 8)}`, INI = "2026-12-23", A = { id: "u1", nama: "PETUGAS A" }, B = { id: "u2", nama: "PETUGAS B" };
let admin: Pool, pool: Pool, pel: typeof import("./db.ts"), pl: typeof import("../form-kontrol/peluang-db.ts"), th: (iso: string, n: number) => string;
const q = async (t: string, v?: unknown[]) => (await pool.query(t, v)).rows;
const kode = (h: object) => (h as { galat?: { kode: string } }).galat?.kode;
const SEMUA = { divisi: null, kode: null }, ALFA = { divisi: ["ALFA"], kode: ["S-A"] };
const beli = async (no: string, cabang: string, item: string, dpp: number, ...lalu: number[]) => { for (const n of lalu) await q(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ($1, $2, $3, $4, $5, $6, 1, 1)`, [th("2026-12-22", -n), cabang, cabang === "ALFA" ? 1 : 2, no, item, dpp]); };

before(async () => {
    if (!PG_URL) return;
    ({ tambahHari: th } = await import("../form-kontrol/saran-stok.ts"));
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
        const w = await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t]);
        for (const { k } of w.rows) if (k !== "id") await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 4 });
    // LIKE menamai ulang kendalanya; ON CONFLICT memakai nama aslinya.
    const [u1] = await q(`SELECT conname FROM pg_constraint WHERE conrelid = 'peluang_jual'::regclass AND contype = 'u'`); await q(`ALTER TABLE peluang_jual RENAME CONSTRAINT "${u1.conname}" TO peluang_jual_unik`);
    for (let i = 0; i < 2; i++) await pool.query(await readFile(new URL("../../db/migrations/0064_pelanggan_360.sql", import.meta.url), "utf8"));
    // Keterangan dari aturan usaha ikut dibaca di halaman toko.
    await pool.query(await readFile(new URL("../../db/migrations/0091_pusat_aturan.sql", import.meta.url), "utf8"));
    await q(`INSERT INTO branch (id, name, suspended) VALUES (1, 'ALFA', false), (2, 'Beta', false), (3, 'GAMMA', false), (9, 'Kantor Pusat', false)`);
    // C-1 = satu toko di tiga divisi; C-2 = kode sama, nama beda; C-3 = nama sama dengan C-1 tetapi kode lain; C-4 = jenis toko beda antar divisi.
    let id = 0;
    for (const [no, nama, b, k, alamat] of [["C-1-AL", "TOKO MELATI", 1, "TT", "Jl. Contoh 1"], ["C-1-BE", "Toko  Melati", 2, "TT", null], ["C-1-GA", "TOKO MELATI", 3, "TT", null], ["C-2-AL", "TOKO MAWAR", 1, "TT", null], ["C-2-BE", "TOKO KENANGA", 2, "TT", null],
        ["C-3-AL", "TOKO MELATI", 1, "TT", null], ["C-4-AL", "TOKO ANGGREK", 1, "TT", null], ["C-4-BE", "TOKO ANGGREK", 2, "MT", null], ["C-5-BE", "TOKO TERATAI", 2, "TT", null]] as const)
        await q(`INSERT INTO customer (id, "customerNo", name, branch_id, category_name, alamat, suspended) VALUES ($1, $2, $3, $4, $5, $6, false)`, [++id, no, nama, b, k, alamat]);
    await q(`INSERT INTO accurate_employee (id, number, branch_id, salesman, suspended) VALUES (1, 'S-A', 1, true, false), (2, 'S-B', 2, true, false)`);
    await q(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, spv_name, accurate_linked) VALUES ('p1', 'us-a', 'S-A', 'SALES A', 'SPV A', true), ('p2', 'us-b', 'S-B', 'SALES B', 'SPV B', true)`);
    for (const [i, s, n, c, p] of [["j1", "S-A", "SALES A", "C-1", "ALFA"], ["j2", "S-B", "SALES B", "C-1", "Beta"], ["j3", "S-A", "SALES A", "C-4-AL", "ALFA"]]) await q(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, principle, hari_kunjungan, visit_frequency, is_active) VALUES ($1, $2, $3, $4, 'X', $5, 'Senin', 2, true)`, [i, s, n, c, p]);
    await q(`INSERT INTO omzet_hari_status (tanggal, faktur, tanpa_rincian, sidik, dihitung_pada) VALUES ('2026-12-22', 1, 0, 'x', now())`);
    for (const [i, no, n, qty] of [[1, "A1", "SABUN CONTOH", 0], [2, "A2", "SAMPO CONTOH", 50], [3, "B1", "KONDISIONER CONTOH", 10], [4, "G1", "VITAMIN CONTOH", 5]]) await q(`INSERT INTO item (id, no, name, quantity, suspended) VALUES ($1, $2, $3, $4, false)`, [i, no, n, qty]);
    await beli("C-1-AL", "ALFA", "A1", 500_000, 80, 68, 56, 44, 32); await beli("C-1-AL", "ALFA", "A2", 100_000, 32); // melewati kebiasaan
    await beli("C-1-BE", "Beta", "B1", 900_000, 70, 50, 30, 10);
    await beli("C-3-AL", "ALFA", "A1", 100_000, 5); await beli("C-4-AL", "ALFA", "A1", 200_000, 40, 30, 20, 10, 2); await beli("C-5-BE", "Beta", "B1", 100_000, 3);
    for (const [i, n, t, d, c, tot, sisa] of [[1, "INV.A1", "20/11/2026", "04/12/2026", "C-1-AL", 600000, 600000], [2, "INV.B1", "12/12/2026", "26/12/2026", "C-1-BE", 900000, 300000]]) await q(`INSERT INTO sales_invoice (id, number, trans_date, due_date, customer_no, total_amount, outstanding) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [i, n, t, d, c, tot, sisa]);
    await q(`INSERT INTO sales_return (id, number, trans_date, customer_no, total_amount) VALUES (1, 'RJN/2612/XA00001', '01/12/2026', 'C-1-AL', 400000), (2, 'RSJ/2612/00001', '02/12/2026', 'C-1-AL', 999), (3, 'RJN/2612/XB00001', '02/12/2026', 'C-1-BE', 5000)`);
    await q(`INSERT INTO no_order_reason (id, reason_code, label) VALUES ('r1', 'STOK', 'Stok masih banyak')`).catch(() => q(`INSERT INTO no_order_reason (reason_code, label) VALUES ('STOK', 'Stok masih banyak')`));
    for (const [i, s, c, p, d, st] of [["k1", "S-A", "C-1", "ALFA", "2026-12-20", "not_order"], ["k2", "S-B", "C-1", "Beta", "2026-12-19", "ordered"]]) await q(`INSERT INTO ao_control_daily (id, sales_code, cust_code, principle, date, period_month, period_year, status, is_visited, no_order_reason_code) VALUES ($1, $2, $3, $4, $5, 12, 2026, $6, true, $7)`, [i, s, c, p, d, st, st === "not_order" ? "STOK" : null]);
    await q(`INSERT INTO invoice_outbox (order_id, customer_no, order_date, state, payload) VALUES ('o1', 'C-1-BE', '2026-12-22', 'queued', '{}'), ('o2', 'C-1-AL', '2026-12-01', 'posted', '{}')`);
    for (const [p, i, no, nama] of [["GAMMA", 1, "G1", "VITAMIN CONTOH"], ["ALFA", 1, "A1", "SABUN CONTOH"]]) await q(`INSERT INTO item_super (id, principle, channel, sales_code, peringkat, kode_barang, nama_barang, periode) VALUES ($3, $1, 'GT', '', $2, $3, $4, '2026-12')`, [p, i, no, nama]);
    process.env.DATABASE_URL = u.toString(); Object.assign((await import("../retur-divisi.ts")).SERI_DIVISI, { XA: "ALFA", XB: "BETA" });
    pel = await import("./db.ts"); pl = await import("../form-kontrol/peluang-db.ts");
});
after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool?.end?.();
    await pool?.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end();
});
const toko = async (no: string, c: Parameters<typeof pel.bacaToko>[1], a = A) => { const h = await pel.bacaToko(no, c, INI, a); assert.ok("toko" in h, JSON.stringify(h)); return h.toko; };

test("cakupan: Sales mendapat divisi karyawannya dan JKS-nya; izin semua divisi = semua; pengesah saja tidak melihat toko", { skip: pgSkip }, async () => {
    const sesi = (id: string, role = "staff") => ({ user: { id, name: "X", role } }) as Parameters<typeof pel.cakupanPelanggan>[0], izin = (...x: string[]) => new Set(x.map((y) => `pelanggan.${y}`));
    assert.deepEqual(await pel.cakupanPelanggan(sesi("us-a"), izin("lihat")), { divisi: ["ALFA"], kode: ["S-A"] });
    assert.deepEqual(await pel.cakupanPelanggan(sesi("us-b"), izin("lihat")), { divisi: ["BETA"], kode: ["S-B"] });
    assert.deepEqual(await pel.cakupanPelanggan(sesi("orang-lain"), izin("lihat")), { divisi: [], kode: [] });
    assert.deepEqual(await pel.cakupanPelanggan(sesi("us-a"), izin("semua_divisi")), SEMUA);
    assert.deepEqual(await pel.cakupanPelanggan(sesi("us-a", "admin"), izin("sahkan_toko")), { divisi: [], kode: [] });
});
test("sebelum disahkan: tiap kode berdiri sendiri, dan divisi lain tidak terbaca", { skip: pgSkip }, async () => {
    assert.deepEqual((await pel.cariToko("melati", SEMUA)).map((x) => [x.no, x.divisi.length]).sort(), [["C-1-AL", 1], ["C-1-BE", 1], ["C-1-GA", 1], ["C-3-AL", 1]]);
    assert.deepEqual((await pel.cariToko("c-1-be", SEMUA)).map((x) => [x.no, x.divisi]), [["C-1-BE", ["BETA"]]]);
    assert.deepEqual(await pel.cariToko("c-1-be", ALFA), []);
});
test("satu toko sebelum dan sesudah disahkan; Sales satu divisi tidak pernah melihat divisi lain", { skip: pgSkip }, async () => {
    const t = await toko("C-1-AL", SEMUA);
    assert.deepEqual([t.grup, t.anggota.map((a) => a.divisi), t.kodeToko], ["belum", ["ALFA"], "C-1"]);
    assert.equal(t.kondisi.kondisi, "berisiko");
    assert.deepEqual(t.sebab, ["Toko ini punya kode lain yang masih membeli: C-3-AL.", "1 dari 1 barang yang biasa dibeli sedang kosong.", "1 nota sudah lewat jatuh tempo, order baru bisa tertahan.", "Retur 60 hari terakhir besar dibanding pembeliannya."]);
    assert.deepEqual([t.nota.ringkas.sisa, t.retur.map((r) => r.nomor), t.kunjungan.map((k) => [k.divisi, k.alasan]), t.tertunda.length, t.jadwal.map((j) => j.sales)], [600000, ["RJN/2612/XA00001"], [["ALFA", "Stok masih banyak"]], 0, ["SALES A"]]);
    assert.equal(kode(await pel.bacaToko("C-1-BE", ALFA, INI, A)), "TOKO_TIDAK_ADA");
    assert.equal(kode(await pel.bacaToko("C-1-AL", { divisi: [], kode: [] }, INI, A)), "TOKO_TIDAK_ADA");

    // Pengesahan: hanya yang kode, nama, dan jenisnya sama; angka yang dilihat petugas harus masih cocok.
    const g = await pel.daftarGrup();
    assert.deepEqual([g.cocok, g.sah, g.rows.map((r) => [r.kode, r.masalah])], [1, 0, [["C-2", "nama_beda"], ["C-4", "jenis_beda"]]]);
    assert.equal(kode(await pel.sahkanCocok(5, A)), "SUDAH_BERUBAH"); assert.equal((await q("SELECT 1 FROM toko_grup")).length, 0);
    assert.deepEqual(await pel.sahkanCocok(1, A), { jumlah: 1 });

    const s = await toko("C-1-AL", SEMUA);
    assert.deepEqual([s.grup, s.anggota.map((a) => a.divisi)], ["sah", ["ALFA", "BETA", "GAMMA"]]);
    assert.deepEqual([s.nota.ringkas.sisa, s.tertunda.length, s.omzet.hari90], [900000, 1, 500_000 * 5 + 100_000 + 900_000 * 4]);
    assert.deepEqual(s.anggota.map((a) => [a.kondisi.kondisi, a.nota?.sisa ?? 0]), [["berisiko", 600000], ["stabil", 300000], ["kurang", 0]], "piutang tetap per divisi");
    const sales = JSON.stringify(await toko("C-1-AL", ALFA));
    for (const bocor of ["BETA", "Beta", "INV.B1", "C-1-BE", "RJN.2", "KONDISIONER", "SALES B", "GAMMA"]) assert.equal(sales.includes(bocor), false, bocor);
    assert.deepEqual((await pel.cariToko("C-1", SEMUA)).filter((x) => x.no.startsWith("C-1")).map((x) => [x.no, x.divisi.length]), [["C-1-AL", 3]]);
    assert.deepEqual((await pel.cariToko("melati", ALFA)).map((x) => [x.no, x.divisi]), [["C-1-AL", ["ALFA"]], ["C-3-AL", ["ALFA"]]]);
    assert.deepEqual(await pel.cariToko("me", SEMUA), [], "kurang dari tiga huruf");
});
test("satu kode difakturkan di dua divisi: tiap divisi hanya membaca miliknya, dan nota divisi lain diberi label divisinya sendiri", { skip: pgSkip }, async () => {
    await beli("C-3-AL", "Beta", "B1", 7_777_000, 6); // pelanggan ALFA, faktur Beta
    await q(`INSERT INTO sales_invoice (id, number, trans_date, due_date, customer_no, total_amount, outstanding, cabang_faktur) VALUES (31, 'INV.SILANG', '16/12/2026', '30/12/2026', 'C-3-AL', 8000000, 8000000, 'Beta'), (32, 'INV.LAMA', '17/12/2026', '30/12/2026', 'C-3-AL', 100000, 100000, NULL)`);
    await q(`INSERT INTO invoice_outbox (order_id, customer_no, order_date, state, payload) VALUES ('o3', 'C-3-AL', '2026-12-22', 'rejected', '{"branchId": 2}'), ('o4', 'C-3-AL', '2026-10-01', 'rejected', '{}')`);
    const a = await toko("C-3-AL", ALFA), teks = JSON.stringify(a);
    for (const bocor of ["KONDISIONER", "INV.SILANG", "BETA"]) assert.equal(teks.includes(bocor), false, bocor);
    assert.deepEqual([a.omzet.hari90, a.nota.baris.map((x) => x.nomor), a.tertunda.length, a.grup], [100_000, ["INV.LAMA"], 0, null]);
    const s = await toko("C-3-AL", SEMUA);
    assert.deepEqual([s.omzet.hari90, s.produk.map((p) => p.divisi).sort(), s.nota.baris.map((x) => [x.nomor, x.divisi]).sort(), s.tertunda.map((x) => x.divisi)], [7_877_000, ["ALFA", "BETA"], [["INV.LAMA", "ALFA"], ["INV.SILANG", "BETA"]], ["BETA"]]);
    // Jumlah tabel per divisi selalu sama dengan totalnya: faktur Beta atas kode ALFA masuk baris BETA.
    await q(`UPDATE sales_invoice SET customer_no = 'C-1-AL' WHERE id = 31`); const g = await toko("C-1-AL", SEMUA);
    assert.deepEqual([g.nota.ringkas.sisa, g.anggota.map((x) => x.nota?.sisa ?? 0)], [8_900_000, [600_000, 8_300_000, 0]]); await q(`UPDATE sales_invoice SET customer_no = 'C-3-AL' WHERE id = 31`);
    const t = await pel.tindakLanjut("ALFA", SEMUA, INI); assert.ok("rows" in t); assert.equal(JSON.stringify(t).includes("7777"), false);
    await q(`DELETE FROM omzet_barang_hari WHERE customer_no = 'C-3-AL' AND cabang = 'Beta'`); await q(`DELETE FROM sales_invoice WHERE id IN (31, 32)`); await q(`DELETE FROM invoice_outbox WHERE order_id IN ('o3', 'o4')`);
});
test("retur dikunci menurut divisi returnya, bukan divisi kode tokonya", { skip: pgSkip }, async () => {
    // Retur Beta besar atas kode ALFA, retur lama tanpa divisi, dan seri yang belum dikenal: ketiganya tidak boleh sampai ke akun ALFA, juga tidak lewat kemungkinan sebab.
    await q(`INSERT INTO sales_return (id, number, trans_date, customer_no, total_amount) VALUES (11, 'RJN/2612/XB00009', '05/12/2026', 'C-3-AL', 7654321), (12, 'SRT.2026.04.00001', '04/04/2026', 'C-3-AL', 6543210), (13, 'RJN/2612/ZZ00001', '05/12/2026', 'C-3-AL', 5432109), (14, 'RJN/2612/XA00009', '06/12/2026', 'C-3-AL', 1000)`);
    // Tabel faktur juga menyimpan salinan retur, kadang tanpa cabang dan kadang bersisa positif: bukan faktur, bukan nota.
    await q(`INSERT INTO sales_invoice (id, number, trans_date, due_date, customer_no, total_amount, outstanding) VALUES (41, 'RJN/2612/XB00009', '05/12/2026', '05/12/2026', 'C-3-AL', 7654321, 7654321), (42, 'SRT.2026.04.00001', '04/04/2026', '04/04/2026', 'C-3-AL', -6543210, -6543210), (43, 'INV/2612/XA00001', '06/12/2026', '20/12/2026', 'C-3-AL', 2000, 2000)`);
    const a = await toko("C-3-AL", ALFA), teks = JSON.stringify(a);
    assert.deepEqual(a.retur, [{ divisi: "ALFA", nomor: "RJN/2612/XA00009", tanggal: "2026-12-06", total: 1000 }]);
    for (const bocor of ["XB00009", "7654321", "SRT.", "ZZ00001", "BETA", "Retur 60 hari"]) assert.equal(teks.includes(bocor), false, bocor);
    assert.deepEqual((await toko("C-3-AL", SEMUA)).retur.map((r) => [r.nomor, r.divisi]), [["RJN/2612/XA00009", "ALFA"], ["RJN/2612/ZZ00001", ""], ["RJN/2612/XB00009", "BETA"], ["SRT.2026.04.00001", ""]]);
    assert.deepEqual([a.faktur.map((f) => f.nomor), a.nota.baris.map((n) => n.nomor), a.nota.ringkas.sisa], [["INV/2612/XA00001"], ["INV/2612/XA00001"], 2000]);
    await q(`DELETE FROM sales_return WHERE id > 10`); await q(`DELETE FROM sales_invoice WHERE id > 40`);
});
test("keluhan toko mengikuti divisi, dan keluhan pelayanan Sales hanya tampil untuk pencatatnya", { skip: pgSkip }, async () => {
    for (const [i, jenis, d, oleh] of [[1, "barang_kurang", "ALFA", "x"], [2, "barang_kurang", "BETA", "x"], [3, "pelayanan_sales", "ALFA", "x"], [4, "pelayanan_sales", "ALFA", A.id]] as const) await q(`INSERT INTO keluhan (id, nomor, jenis, customer_no, kode_toko, toko, divisi, uraian, sumber, pelapor_id, pelapor_nama)
        VALUES ($1, $2, $3, 'C-3-AL', 'C-3', 'TOKO CONTOH', $4, 'Uraian contoh keluhan', 'telepon', $5, 'PENCATAT')`, [`11111111-2222-4333-8444-55555555555${i}`, `KL-2026-0000${i}`, jenis, d, oleh]);
    assert.deepEqual((await toko("C-3-AL", ALFA)).keluhan.map((k) => k.nomor).sort(), ["KL-2026-00001", "KL-2026-00004"]);
    await q("DELETE FROM keluhan");
});
test("kode yang nonaktif di Accurate tetap tampil bersama notanya, dari mana pun kelompoknya dibuka", { skip: pgSkip }, async () => {
    await q(`UPDATE customer SET suspended = true WHERE "customerNo" = 'C-1-AL'`);
    for (const no of ["C-1-AL", "C-1-BE"]) {
        const t = await toko(no, SEMUA);
        assert.deepEqual([t.no, t.anggota.map((a) => [a.no, a.nonaktif]), t.nota.ringkas.sisa], [no, [["C-1-BE", false], ["C-1-GA", false], ["C-1-AL", true]], 900_000]);
    }
    await q(`UPDATE customer SET suspended = false WHERE "customerNo" = 'C-1-AL'`);
});
test("nama yang berubah sesudah disahkan keluar dari kelompok sampai diperiksa lagi", { skip: pgSkip }, async () => {
    await q(`UPDATE customer SET name = 'TOKO PEMILIK BARU' WHERE "customerNo" = 'C-1-GA'`);
    assert.deepEqual((await toko("C-1-AL", SEMUA)).anggota.map((a) => a.divisi), ["ALFA", "BETA"]);
    assert.equal((await toko("C-1-GA", SEMUA)).grup, "berubah");
    const c = await pel.tambahCatatan({ no: "C-1-GA", jenis: "kendala_kirim", isi: "Gang sempit, pakai motor", sumber: "kunjungan" }, SEMUA, B); assert.ok("id" in c);
    assert.deepEqual((await toko("C-1-AL", ALFA)).catatan, [], "catatan toko yang sudah keluar dari kelompok tidak ikut terbaca"); await pel.tarikCatatan(c.id, false, B);
    const r = (await pel.daftarGrup()).rows[0];
    assert.deepEqual([r.kode, r.masalah, r.nama], ["C-1", "nama_berubah", ["TOKOMELATI", "TOKOPEMILIKBARU"]]);
    assert.equal(kode(await pel.putusGrup({ toko: [{ kode: "C-1", nama: ["TOKOMELATI"] }], keputusan: "satu_toko", catatan: "Sudah dicek ke toko" }, A)), "SUDAH_BERUBAH", "nama yang dilihat petugas tidak sama dengan yang ada");
    await q(`UPDATE customer SET name = 'TOKO MELATI' WHERE "customerNo" = 'C-1-GA'`);
    assert.equal(kode(await pel.putusGrup({ toko: [{ kode: "C-2", nama: ["TOKOKENANGA", "TOKOMAWAR"] }], keputusan: "beda_toko", catatan: "x" }, A)), "ALASAN_KURANG");
    assert.deepEqual(await pel.putusGrup({ toko: [{ kode: "C-2", nama: ["TOKOMAWAR", "TOKOKENANGA"] }, { kode: "C-99", nama: ["X"] }], keputusan: "beda_toko", catatan: "Alamatnya berbeda" }, A), { jumlah: 1, lewat: 1 });
    assert.deepEqual([(await toko("C-2-AL", SEMUA)).grup, (await toko("C-2-AL", SEMUA)).anggota.length], ["beda", 1]);
});
test("daftar tindak lanjut: Sales hanya toko JKS-nya, divisi lain ditolak, angka per kondisi lengkap", { skip: pgSkip }, async () => {
    const s = await pel.tindakLanjut("Alfa", ALFA, INI); assert.ok("rows" in s);
    assert.deepEqual([s.rows.map((r) => [r.no, r.kondisi, r.kunjungan]), s.jumlah], [[["C-1-AL", "berisiko", "2026-12-20"]], { berisiko: 1, stabil: 1 }]);
    const semua = await pel.tindakLanjut("ALFA", SEMUA, INI); assert.ok("rows" in semua);
    assert.deepEqual(semua.jumlah, { berisiko: 1, stabil: 1, kurang: 1 });
    assert.equal(kode(await pel.tindakLanjut("BETA", ALFA, INI)), "DIVISI_TIDAK_ADA");
});
test("catatan lapangan: operasional terbaca lintas divisi hanya sesudah disahkan, sisanya milik divisinya; ditarik oleh pembuatnya", { skip: pgSkip }, async () => {
    const isi = (jenis: string, no = "C-1-BE") => ({ no, jenis, isi: "Terima barang sesudah jam 10 pagi", sumber: "pemilik" });
    const a = await pel.tambahCatatan(isi("hari_terima"), { divisi: ["BETA"], kode: ["S-B"] }, B), b = await pel.tambahCatatan(isi("kesepakatan"), SEMUA, B); assert.ok("id" in a && "id" in b);
    assert.equal(kode(await pel.tambahCatatan(isi("hari_terima"), ALFA, A)), "TOKO_TIDAK_ADA");
    assert.equal(kode(await pel.tambahCatatan({ ...isi("lainnya"), isi: "Telepon 081234567890" }, SEMUA, A)), "CATATAN_TIDAK_VALID");
    assert.deepEqual((await toko("C-1-AL", ALFA)).catatan.map((c) => [c.jenis, c.olehNama, c.milik]), [["hari_terima", "PETUGAS B", false]]);
    assert.deepEqual((await toko("C-1-AL", SEMUA, B)).catatan.map((c) => [c.jenis, c.milik]), [["kesepakatan", true], ["hari_terima", true]]);
    assert.equal(kode(await pel.tarikCatatan(a.id, false, A)), "CATATAN_BERUBAH");
    assert.deepEqual(await pel.tarikCatatan(a.id, false, B), { id: a.id }); assert.equal(kode(await pel.tarikCatatan(a.id, true, A)), "CATATAN_BERUBAH");
    assert.equal((await toko("C-1-AL", ALFA)).catatan.length, 0);
});
test("usulan peluang: langsung ke Sales bila jelas, selain itu ke BD; pengusul diakui; satu per toko, principal, dan bulan", { skip: pgSkip }, async () => {
    const usul = (no: string, principle: string, c: Parameters<typeof pel.usulPeluang>[1] = SEMUA) => pel.usulPeluang({ no, principle, alasan: "Pemilik menanyakan vitamin rambut" }, c, A, INI);
    assert.deepEqual([kode(await usul("C-1-AL", " alfa ", ALFA)), kode(await usul("C-1-BE", "GAMMA", ALFA))], ["PRINCIPAL_SENDIRI", "TOKO_TIDAK_ADA"]);
    assert.deepEqual(await usul("C-1-AL", "gamma", ALFA), { tercatat: true }); // terdaftar di GAMMA tetapi tidak ada pemilik JKS
    assert.deepEqual(await usul("C-1-BE", "GAMMA"), { tercatat: false });
    assert.deepEqual(await usul("C-1-AL", "BETA"), { tercatat: true }, "jawabannya sama walau toko sudah membeli dari Beta");
    assert.deepEqual(await usul("C-5-BE", "ALFA"), { tercatat: true }); // belum terdaftar di ALFA
    assert.deepEqual([kode(await usul("C-1-AL", "Kantor Pusat")), kode(await usul("C-77", "ALFA"))], ["PRINCIPAL_TIDAK_ADA", "TOKO_TIDAK_ADA"]);
    const p = await pl.daftarPeluang(null, INI);
    assert.deepEqual(p.map((x) => [x.principle, x.status, x.pengusul, x.skor]).sort(), [["ALFA", "menunggu_bd", "PETUGAS A", 0], ["Beta", "menunggu_bd", "PETUGAS A", 0], ["GAMMA", "menunggu_bd", "PETUGAS A", 0]]);
    assert.match(p.find((x) => x.principle === "Beta")!.kalimat, /sudah membeli principal ini/); assert.deepEqual(p.find((x) => x.principle === "GAMMA")!.barang, [{ kode: "G1", nama: "VITAMIN CONTOH" }]);
    assert.deepEqual((await toko("C-1-AL", ALFA)).peluang, [], "Sales ALFA tidak melihat peluang divisi lain");
    await q(`DELETE FROM peluang_jual WHERE principle = 'GAMMA'`);
    await q(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, principle, is_active) VALUES ('j9', 'S-G', 'SALES G', 'C-1', 'X', 'GAMMA', true)`);
    // Order yang sudah masuk antrean berarti toko ini sudah membeli: tetap ke BD, tidak langsung ke Sales.
    await q(`INSERT INTO invoice_outbox (order_id, customer_no, order_date, state, payload) VALUES ('o5', 'C-1-GA', '2026-12-23', 'queued', '{}')`);
    assert.deepEqual(await usul("C-1-AL", "GAMMA"), { tercatat: true }); assert.match((await pl.daftarPeluang(null, INI)).find((x) => x.principle === "GAMMA")!.kalimat, /sudah membeli principal ini/);
    await q(`UPDATE invoice_outbox SET state = 'rejected' WHERE order_id = 'o5'`); await q(`DELETE FROM peluang_jual WHERE principle = 'GAMMA'`); // order yang ditolak Accurate bukan pembelian
    assert.deepEqual(await usul("C-1-AL", "GAMMA"), { tercatat: true }); await q(`DELETE FROM invoice_outbox WHERE order_id = 'o5'`);
    assert.deepEqual((await pl.daftarPeluang(["S-G"], INI)).map((x) => [x.status, x.kalimat]), [["diteruskan", "Diusulkan PETUGAS A: Pemilik menanyakan vitamin rambut"]]);
    // Kode dasar sama tetapi toko lain (C-2 diputus berbeda): usulannya tidak menempel ke toko itu.
    assert.deepEqual(await usul("C-2-BE", "GAMMA"), { tercatat: true });
    assert.deepEqual([(await toko("C-2-AL", SEMUA)).peluang.length, (await toko("C-2-BE", SEMUA)).peluang.map((p) => p.custName)], [0, ["TOKO KENANGA"]]); await q(`DELETE FROM peluang_jual WHERE kode_toko = 'C-2'`);
});
test("usulan yang tokonya baru didaftarkan belakangan tetap dikenali fakturnya; pembelian ulang dihitung hanya dari yang umurnya cukup", { skip: pgSkip }, async () => {
    await q(`UPDATE peluang_jual SET status = 'diteruskan', sales_code = 'S-A', dibuat_pada = '2026-09-01' WHERE principle = 'ALFA'`);
    await q(`INSERT INTO customer (id, "customerNo", name, branch_id, category_name, suspended) VALUES (50, 'C-5-AL', 'TOKO TERATAI', 1, 'TT', false)`);
    await beli("C-5-AL", "ALFA", "A1", 400_000, 70, 45, 5); // pertama 70 hari lalu, ulang 25 hari kemudian
    await beli("C-9-AL", "ALFA", "A1", 100_000, 65); await beli("C-8-AL", "ALFA", "A1", 1, 182); // pembanding: sekali beli; dan awal data
    await q(`UPDATE peluang_jual SET status = 'diteruskan', sales_code = 'S-B', dibuat_pada = '2026-12-01' WHERE principle = 'Beta'`); // toko yang memang sudah membeli Beta waktu diusulkan
    assert.equal((await pl.segarkanPeluang(INI)).berhasil, 1, "faktur Beta sesudah usulan bukan keberhasilan");
    const h = await pl.hasilPeluang(INI), a = h.rows.find((r) => r.principle === "ALFA")!;
    assert.deepEqual([a.berhasil, a.omzet, a.matang30, a.ulang30, a.matang60, a.ulang60, a.matang90], [1, 1_200_000, 1, 1, 1, 1, 0]);
    assert.deepEqual([a.banding.matang60 >= 1, a.banding.ulang60 < a.banding.matang60], [true, true]);
    assert.deepEqual(h.pengusul, [{ nama: "PETUGAS A", usulan: 3, berhasil: 1 }]);
});
test("hubungan produk yang disahkan BD menaikkan kesesuaian kebutuhan; usulan dan yang ditolak tidak dihitung; toko yang diputus berbeda tidak ikut", { skip: pgSkip }, async () => {
    await q(`DELETE FROM peluang_jual`); await q(`UPDATE jks_master SET sales_code = 'S-G' WHERE id = 'j9'`);
    await q(`INSERT INTO barang_katalog (item_no, principal, jenis, status, diubah_nama) VALUES ('B1', 'BETA', 'Kondisioner', 'sah', 'BD'), ('A1', 'ALFA', 'Sabun', 'usulan', 'BD')`);
    await q(`INSERT INTO barang_relasi (principal_asal, jenis_asal, principal_tujuan, jenis_tujuan, hubungan, status, diputus_nama) VALUES ('BETA', 'Kondisioner', 'GAMMA', 'Vitamin', 'pelengkap', 'sah', 'BD'), ('ALFA', 'Sabun', 'GAMMA', 'Vitamin', 'pelengkap', 'usulan', NULL)`);
    // Lima toko lain membeli GAMMA supaya principal itu dianggap cocok untuk toko sejenis.
    for (let i = 0; i < 6; i++) { for (const [b, x] of [[1, "AL"], [2, "BE"], [3, "GA"]] as const) await q(`INSERT INTO customer (id, "customerNo", name, branch_id, category_name, suspended) VALUES ($1, $2, $3, $4, 'TT', false)`, [100 + i * 3 + b, `C-6${i}-${x}`, `TOKO CONTOH ${i}`, b]);
        await beli(`C-6${i}-AL`, "ALFA", "A1", 100_000, 9, 4); await beli(`C-6${i}-BE`, "Beta", "B1", 100_000, 9, 4); await beli(`C-6${i}-GA`, "GAMMA", "G1", 100_000, 9, 4); }
    // Satu usulan orang tidak menghentikan daftar bulanan otomatis.
    assert.deepEqual(await pel.usulPeluang({ no: "C-4-AL", principle: "GAMMA", alasan: "Pemilik menanyakan vitamin" }, SEMUA, A, INI), { tercatat: true });
    assert.equal((await pl.segarkanPeluang(INI)).baru > 0, true); assert.equal((await pl.segarkanPeluang(INI)).baru, 0);
    const f = await q(`SELECT principle, faktor->>'kategori' AS k FROM peluang_jual WHERE kode_toko = 'C-1'`);
    assert.deepEqual(f, [{ principle: "GAMMA", k: "100" }]);
    await q(`DELETE FROM peluang_jual`); await q(`UPDATE toko_grup SET keputusan = 'beda_toko' WHERE kode_toko = 'C-1'`);
    await pl.segarkanPeluang(INI, true);
    assert.equal((await q(`SELECT 1 FROM peluang_jual WHERE kode_toko = 'C-1'`)).length, 0);
});
