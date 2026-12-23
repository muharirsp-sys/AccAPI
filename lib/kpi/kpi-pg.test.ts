/* Rekonsiliasi KPI, telusur, pengesahan, terbitan, rencana harian, dan corong kunjungan (P0.6; 0061) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi):
 * skema sekali-pakai, data rekaan. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { IZIN_KPI } from "./kamus.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["app_setting", "customer", "branch", "accurate_employee", "sales_invoice", "sales_return", "sales_targets", "sales_daily_progress", "jks_master", "ao_control_daily", "kunjungan_luar_rute", "sales_profile", "principal_order_line", "principal_order_batch", "usulan_frekuensi", "no_order_reason",
    "kasir_pelunasan", "kasir_pelunasan_faktur", "kasir_pelunasan_baca", "omzet_barang_hari", "omzet_hari_status", "kalender_kerja", "pengganti_kunjungan"];
const skema = `uji_kamus_${randomUUID().slice(0, 8)}`, T = "2026-12-10"; // Kamis
let admin: Pool, pool: Pool;
let k: typeof import("./db.ts"), o: typeof import("../form-kontrol/omzet-barang.ts"), r: typeof import("./rencana-db.ts"), s: typeof import("../kpi-sales-db.ts");
const q = (t: string, v?: unknown[]) => pool.query(t, v);
let id = 0;
/** `barang` = [kode, dpp, harga] per baris; null = rincian belum terbaca. Total = DPP + 11%. */
async function faktur(tgl: string, cust: string, sales: number, cabang: string, barang: [string, number, number][] | null, total?: number) {
    const dpp = barang?.reduce((n, b) => n + b[1], 0) ?? null, j = JSON.stringify({ masterSalesmanId: sales, detailItem: (barang ?? []).map(([no, d, harga]) => ({ item: { no }, dppAmount: d, quantity: 1, unitPrice: harga, grossAmount: harga })) });
    await q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, salesman_id, dpp, cabang_faktur, total_amount, raw_data, synced_at) VALUES ($1, $2, $3, $4, $4, $5, $6, $7, $8, to_jsonb($9::text), now())`,
        [++id, `INV/${id}`, tgl, cust, sales, dpp, barang ? cabang : null, total ?? dpp! * 1.11, j]);
    return id;
}
before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
        const w = await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t]);
        for (const { k: kolom } of w.rows) if (kolom !== "id") await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${kolom}" DROP NOT NULL`).catch(() => {});
    }
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 3 });
    // Tabel baru dibuat migrasinya sendiri (LIKE tidak menyalin urutan nomor dan pemicunya); dijalankan dua kali = bukti idempoten.
    for (let i = 0; i < 2; i++) await q(await readFile(new URL("../../db/migrations/0061_kamus_kpi.sql", import.meta.url), "utf8"));
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'PRINSIP A', false, false), (2, 'PRINSIP B', false, false), (3, 'PRINSIP C', false, false)`);
    await q(`INSERT INTO accurate_employee (id, number, name, branch_id) VALUES (101, 'S-A', 'SALES A', 1), (102, 'S-B', 'SALES B', 2), (103, 'S-C', 'SALES C', 3), (109, 'OFFICE-A', 'OFFICE_ A', 1)`);
    // T1 membeli tiga principal; T2 dua; T3 satu tetapi namanya berbeda antar divisi (Q1158, Q1164): 6 hubungan, 2 toko pasti + 1 perlu diperiksa.
    let c = 0;
    for (const [no, nama, b] of [["C-T1-PA", "TOKO SATU", 1], ["C-T1-PB", "Toko Satu.", 2], ["C-T1-PC", "TOKO SATU", 3], ["C-T2-PA", "TOKO DUA", 1], ["C-T2-PB", "TOKO DUA", 2], ["C-T3-PA", "TOKO TIGA", 1], ["C-T3-PB", "TOKO LAIN", 2]] as const)
        await q(`INSERT INTO customer (id, "customerNo", name, branch_id, suspended) VALUES ($1, $2, $3, $4, false)`, [++c, no, nama, b]);
    // Nomor pelanggan yang sama tersimpan dua kali (satunya sudah nonaktif): nilai retur dan tokonya tidak boleh dobel.
    await q(`INSERT INTO customer (id, "customerNo", name, branch_id, suspended) VALUES ($1, 'C-T1-PA', 'TOKO SATU', 1, true)`, [++c]);
    const f1 = await faktur("01/12/2026", "C-T1-PA", 101, "PRINSIP A", [["X", 90, 100], ["Y", 0, 50]]);
    await faktur("01/12/2026", "C-T1-PA", 101, "PRINSIP A", [["X", 10, 10]]); // toko dan tanggal sama = satu EC
    await faktur("03/12/2026", "C-T2-PA", 109, "PRINSIP A", [["X", 200, 200]]);
    await faktur("04/12/2026", "C-T3-PA", 101, "PRINSIP A", [["X", 50, 50]]);
    const f5 = await faktur("04/12/2026", "C-T1-PB", 102, "PRINSIP B", [["Z", 300, 400]]);
    await faktur("05/12/2026", "C-T2-PB", 102, "prinsip  b", [["Z", 100, 100]]);
    await faktur("05/12/2026", "C-T1-PC", 0, "PRINSIP C", [["W", 40, 40]]); // tanpa Sales
    await faktur("05/12/2026", "C-T1-PC", 103, "PRINSIP C", null, 77); // rincian belum terbaca
    await q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, total_amount, dpp, cabang_faktur) VALUES (900, 'RJN/1', '02/12/2026', 'C-T1-PA', 0, 0, 'PRINSIP A'), (901, 'DFT/1', '02/12/2026', 'C-T1-PA', 999, 900, 'PRINSIP A')`);
    await faktur("02/11/2026", "C-T1-PA", 101, "PRINSIP A", [["X", 160, 160]]);
    await faktur("30/11/2026", "C-T1-PA", 101, "PRINSIP A", [["X", 999, 999]]);
    await faktur("03/11/2026", "C-T9-PD", 101, "PRINSIP D", [["V", 70, 70]]); // bulan ini belum menjual: tetap tampil
    // Retur Desember atas faktur November mengurangi Desember; RSJ dan retur November tidak.
    await q(`INSERT INTO sales_return (id, number, trans_date, customer_no, total_amount) VALUES (1, 'RJN/11', '05/12/2026', 'C-T1-PA', 20), (2, 'RSJ/1', '05/12/2026', 'C-T1-PA', 500), (3, 'RJN/10', '30/11/2026', 'C-T1-PA', 700)`);
    await q(`INSERT INTO sales_daily_progress (id, sales_code, principle, branch, date, period_month, period_year, achieved_value_dpp) VALUES ('d1', 'S-A', 'PT CONTOH', 'Prinsip A', '2026-12-05', 12, 2026, 310), ('d0', 'S-A', 'PT CONTOH', 'PRINSIP A', '2026-11-30', 12, 2026, 20), -- bertanggal di luar bulannya: tetap ikut, sama seperti Insentif
        ('d2', 'S-A', 'PT CONTOH', 'PRINSIP A', '2026-12-08', 12, 2026, 999)`); // sesudah tanggal data faktur: tidak ikut dibandingkan
    await q(`INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, metode, cheque_amount) VALUES ('db', 1, 'P1', '2026-12-04', 'CASH_OTHER', 150), ('db', 2, 'P2', '2026-11-30', 'BANK_TRANSFER', 40), ('db', 3, 'P3', '2026-12-04', 'OTHERS', 0)`);
    await q(`INSERT INTO kasir_pelunasan_faktur (database_id, pelunasan_id, faktur_id, invoice_payment) VALUES ('db', 1, $1, 100), ('db', 1, $2, 50), ('db', 2, $1, 40), ('db', 3, $1, 1000000)`, [f1, f5]);
    await q(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, visit_frequency, is_active, target_toko, created_at, updated_at) VALUES
        ('j1', 'S-A', 'SALES A', 'C-T1', 'TOKO SATU', 'Senin', 'all', 'PRINSIP A', 4, true, 400, now(), now()), ('j2', 'S-A', 'SALES A', 'C-T2', 'TOKO DUA', 'Sabtu', 'all', 'PRINSIP A', 4, true, 100, now(), now()),
        ('j3', 'S-A', 'SALES A', 'C-T3', 'TOKO TIGA', 'Rabu', 'all', 'PRINSIP A', 4, true, 0, now(), now()), ('j4', 'S-A', 'SALES A', 'C-T9', 'TUTUP', 'Rabu', 'all', 'PRINSIP A', 4, false, 900, now(), now())`);
    await q(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, spv_name, accurate_linked, created_at, updated_at) VALUES ('p1', 'u9', 'S-A', 'SALES A', 'SPV X', true, now(), now())`);
    process.env.DATABASE_URL = u.toString();
    Object.assign((await import("../retur-divisi.ts")).SERI_DIVISI, { XA: "PRINSIP A", XB: "PRINSIP B" });
    [k, o, r, s] = [await import("./db.ts"), await import("../form-kontrol/omzet-barang.ts"), await import("./rencana-db.ts"), await import("../kpi-sales-db.ts")];
    for (const t of await o.tanggalBasi("2026-11-01", "2026-12-09")) await o.hitungHari(t);
});
after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool?.end?.();
    await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end();
});
const galat = (x: object) => ("galat" in x ? (x.galat as { kode: string }).kode : "ok");
const ORANG = { id: "u1", nama: "PENGESAH" };

test("rekonsiliasi: sumber terpisah, principal disatukan ejaannya, dan data yang belum lengkap tidak dibaca nol", { skip: pgSkip }, async () => {
    const d = (await k.rekonsiliasi("2026-12", T))!, a = d.baris.find((b) => b.principal === "PRINSIP A")!, b = d.baris.find((x) => x.principal === "PRINSIP B")!;
    assert.deepEqual([d.sampai, d.berjalan, d.targetDari, d.baris.map((x) => x.principal)], ["2026-12-05", true, "jks", ["PRINSIP B", "PRINSIP A", "PRINSIP C", "", "PRINSIP D"]]);
    assert.deepEqual([a.faktur, a.dpp, a.dppBarang, a.bruto, Math.round(a.total * 100) / 100, a.retur, a.dokumenRetur, a.realisasi], [4, 350, 350, 410, 388.5, 20, 1, 330]);
    assert.deepEqual(a.closing, { sampai: "2026-12-05", salesBelum: 0, dpp: 350, bruto: 410, lengkap: true });
    assert.deepEqual([a.ao, a.aoSales, a.ec, a.outlet, a.outletPeriksa, a.bertarget, a.tanpaTarget, a.kantor], [3, 3, 3, 2, 1, 150, 0, 200]);
    assert.deepEqual([b.dppBarang, b.bruto, b.tanpaTarget, b.realisasi], [400, 500, 400, null]);
    assert.deepEqual([d.baris.find((x) => x.principal === "")!.nilaiTanpaRincian, d.kelengkapan.tanpaRincian, d.total.kantor], [77, 1, 240]);
    // Q1164: enam hubungan toko-principal, dua toko fisik pasti dan satu yang namanya berbeda.
    assert.deepEqual([d.total.ao, d.total.outlet, d.total.outletPeriksa, d.total.realisasi, d.total.penerimaan], [6, 2, 1, null, null]);
    // 1-5 Desember = 5 hari kerja (Sabtu ikut); 2-6 November sama banyak, jadi 160 terhitung dan 999 di akhir bulan tidak.
    assert.deepEqual(a.setara, { hariKe: 5, sampai: "2026-11-06", penuh: false, nilai: 160 });
    assert.deepEqual([d.baris.at(-1)!.setara?.nilai, d.total.setara?.nilai], [70, 230]);
    assert.equal(await k.rekonsiliasi("2026-10", T), null);
});
test("penerimaan kas: dinilai hanya bila semua tanggalnya lengkap dibaca, dibagi menurut principal fakturnya", { skip: pgSkip }, async () => {
    await q(`INSERT INTO kasir_pelunasan_baca (database_id, tanggal, status, pemicu, jumlah_daftar, sisa_detail, selesai_pada, lengkap_pada) SELECT 'db', d::date, 'lengkap', 'uji', 1, 0, now(), now() FROM generate_series('2026-12-01'::date, '2026-12-05'::date, '1 day') d`);
    const d = (await k.rekonsiliasi("2026-12", T))!;
    assert.deepEqual([d.kelengkapan.hariKas, d.total.penerimaan, d.baris.map((b) => b.penerimaan)], [{ terbaca: 5, perlu: 5 }, 150, [50, 100, 0, 0, 0]]);
    // Cara bayar yang belum dikenal tidak ditebak sebagai uang dan tidak dibuang diam-diam.
    await q("UPDATE kasir_pelunasan SET metode = 'CREDIT_CARD' WHERE pelunasan_id = 3");
    const x = (await k.rekonsiliasi("2026-12", T))!;
    assert.deepEqual([x.kelengkapan.metodeAsing, x.total.penerimaan, x.baris.map((b) => b.penerimaan)], [1, null, [50, null, 0, 0, 0]]);
    await q("UPDATE kasir_pelunasan SET metode = 'OTHERS' WHERE pelunasan_id = 3");
});
test("file closing: nama supervisor bukan principal, dan closing yang baru sebagian dibandingkan sampai tanggal terakhirnya", { skip: pgSkip }, async () => {
    const isi = async () => { const d = (await k.rekonsiliasi("2026-12", T))!, a = d.baris.find((b) => b.principal === "PRINSIP A")!; return [d.baris.length, d.targetDari, d.kelengkapan.closingAsing, a.realisasi, a.closing && [a.closing.sampai, a.closing.dpp, a.closing.lengkap, a.closing.salesBelum]]; };
    await q("UPDATE sales_daily_progress SET date = '2026-12-03' WHERE id = 'd1'");
    assert.deepEqual(await isi(), [5, "jks", 0, 330, ["2026-12-03", 300, false, 1]]);
    // File Sales lain sudah sampai tanggal 5; file S-A yang berhenti di tanggal 3 tetap membuat divisinya belum lengkap.
    await q(`INSERT INTO sales_daily_progress (id, sales_code, principle, branch, date, period_month, period_year, achieved_value_dpp) VALUES ('d4', 'OFFICE-A', 'PT CONTOH', 'PRINSIP A', '2026-12-05', 12, 2026, 5)`);
    assert.deepEqual(await isi(), [5, "jks", 0, 335, ["2026-12-05", 350, false, 1]]);
    await q("DELETE FROM sales_daily_progress WHERE id = 'd4'");
    await q(`INSERT INTO sales_daily_progress (id, sales_code, principle, branch, date, period_month, period_year, achieved_value_dpp) VALUES ('d3', 'S-B', 'PT LAIN', 'NAMA SPV', '2026-12-04', 12, 2026, 70)`);
    assert.deepEqual(await isi(), [5, "jks", 1, 330, ["2026-12-03", 300, false, 1]]);
    // Bulan lalu PT LAIN tercatat di PRINSIP A, jadi seluruh barisnya bulan ini tertimpa dan divisi itu kurang. Bulan yang sudah selesai tidak dipotong tanggal.
    await q(`INSERT INTO sales_daily_progress (id, sales_code, principle, branch, date, period_month, period_year, achieved_value_dpp) VALUES ('d5', 'S-B', 'PT LAIN', 'PRINSIP A', '2026-12-01', 11, 2026, 5)`);
    assert.deepEqual([await isi(), (await k.rekonsiliasi("2026-11", T))!.baris.find((b) => b.principal === "PRINSIP A")!.realisasi], [[5, "jks", 1, null, null], 5]);
    await q("DELETE FROM sales_daily_progress WHERE id = 'd5'");
    await q("UPDATE sales_daily_progress SET principle = 'PT CONTOH' WHERE id = 'd3'"); // sebagian baris PRINSIP A tertimpa
    await q(`INSERT INTO sales_targets (id, sales_code, period_month, period_year, target_value) VALUES ('t1', 'S-B', 12, 2026, 10)`);
    assert.deepEqual(await isi(), [5, "campuran", 1, null, null]);
    await q("DELETE FROM sales_targets"); await q("DELETE FROM sales_daily_progress WHERE id = 'd3'"); await q("UPDATE sales_daily_progress SET date = '2026-12-05' WHERE id = 'd1'");
});
test("telusur: jumlahnya sama dengan rekonsiliasi di setiap tingkat sampai nomor faktur; retur dan toko perlu diperiksa ikut", { skip: pgSkip }, async () => {
    const t = (jenis: Parameters<typeof k.telusur>[0]["jenis"], x: object = {}) => k.telusur({ periode: "2026-12", sampai: "2026-12-05", jenis, principal: "PRINSIP A", sales: "", toko: "", ...x }, T);
    const a = await t("sales"), d0 = (await k.rekonsiliasi("2026-12", T))!;
    assert.deepEqual([a.nilai, a.jumlah, a.baris.map((x) => [x.kode, x.nilai, x.golongan])], [350, 2, [["OFFICE-A", 200, "kantor"], ["S-A", 150, "bertarget"]]]);
    const b = await t("toko", { sales: "S-A" });
    assert.deepEqual([b.nilai, b.baris.map((x) => x.kode)], [150, ["C-T1-PA", "C-T3-PA"]]);
    const c = await t("faktur", { sales: "S-A", toko: "C-T1-PA" });
    assert.deepEqual([c.nilai, c.baris.map((x) => [x.kode, x.nilai])], [100, [["INV/1", 90], ["INV/2", 10]]]);
    assert.deepEqual((await t("faktur", { principal: "PRINSIP C", sales: "", toko: "C-T1-PC" })).baris.map((x) => x.kode), ["INV/7"]);
    assert.deepEqual([d0.kelengkapan.nomorGanda, (await t("nomor_ganda")).jumlah], [0, 0]);
    await q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, total_amount, dpp, cabang_faktur) VALUES (950, 'INV/1', '01/12/2026', 'C-T1-PA', 9, 8, 'PRINSIP A')`);
    assert.deepEqual([(await k.rekonsiliasi("2026-12", T))!.kelengkapan.nomorGanda, (await t("nomor_ganda")).baris.map((x) => [x.kode, x.rincian])], [1, [["INV/1", "2 salinan, 01/12/2026"]]]);
    await q("DELETE FROM sales_invoice WHERE id = 950");
    assert.deepEqual([(await t("retur")).baris.map((x) => x.kode), (await t("tanpa_rincian")).baris.map((x) => x.kode), (await t("outlet_periksa")).baris.map((x) => x.kode)], [["RJN/11"], ["INV/8"], ["C-T3"]]);
    // Toko yang pelanggannya tidak ada di master ikut dihitung dan ikut terlihat.
    await q(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur, bruto) VALUES ('2026-12-05', 'PRINSIP A', 101, 'C-T8-PA', 'X', 1, 1, 1, 1)`);
    assert.deepEqual([(await k.rekonsiliasi("2026-12", T))!.total.outletPeriksa, (await t("outlet_periksa")).baris.map((x) => [x.kode, x.nama])], [2, [["C-T3", "TOKO LAIN / TOKO TIGA"], ["C-T8", "Tidak ada di master pelanggan"]]]);
    await q("DELETE FROM omzet_barang_hari WHERE customer_no = 'C-T8-PA'");
});
test("pengesahan: tersimpan dengan salinan isinya, hanya bertambah, dan putusan terakhir yang berlaku", { skip: pgSkip }, async () => {
    const izin = new Set<string>([IZIN_KPI.finance]), status = async (kode: string) => (await k.bacaKamus()).find((d) => d.kode === kode)!;
    assert.deepEqual([(await status("value")).status, (await status("value")).putusan], ["menunggu", null]);
    assert.deepEqual([galat(await k.sahkan({ kode: "ao", versi: 1, keputusan: "disahkan", catatan: "" }, izin, ORANG)), galat(await k.sahkan({ kode: "value", versi: 1, keputusan: "disahkan", catatan: "" }, izin, ORANG))], ["FORBIDDEN", "ok"]);
    assert.deepEqual([(await status("value")).status, (await status("value")).putusan?.nama, (await status("ao")).status], ["disahkan", "PENGESAH", "menunggu"]);
    assert.equal(galat(await k.sahkan({ kode: "value", versi: 1, keputusan: "ditolak", catatan: "belum cocok dengan laporan" }, izin, ORANG)), "ok");
    assert.equal((await status("value")).status, "ditolak");
    for (const t of ["UPDATE kpi_pengesahan SET nama = 'x'", "DELETE FROM kpi_pengesahan", "TRUNCATE kpi_pengesahan", "INSERT INTO kpi_pengesahan (kode, versi, keputusan, isi, oleh, nama) VALUES ('value', 1, 'ditolak', '{}', 'u', 'n')"]) await assert.rejects(q(t), undefined, t);
});
test("terbitan: angka dibekukan, dua penerbit bersamaan = satu terbitan, terbitan kedua wajib beralasan", { skip: pgSkip }, async () => {
    const isi = { periode: "2026-12", ke: 1, catatan: "" };
    assert.deepEqual([galat(await k.terbitkan({ ...isi, periode: "2026-13" }, ORANG, T)), galat(await k.terbitkan({ ...isi, periode: "2026-10" }, ORANG, T))], ["PERIODE_TIDAK_VALID", "BELUM_ADA_DATA"]);
    await q("UPDATE omzet_barang_hari SET bruto = NULL WHERE customer_no = 'C-T3-PA'");
    assert.equal(galat(await k.terbitkan(isi, ORANG, T)), "BRUTO_BELUM_DIHITUNG");
    await q("UPDATE omzet_barang_hari SET bruto = 50 WHERE customer_no = 'C-T3-PA'");
    assert.deepEqual((await Promise.all([k.terbitkan(isi, ORANG, T), k.terbitkan(isi, ORANG, T)])).map(galat).sort(), ["SUDAH_TERBIT", "ok"]);
    await q(`INSERT INTO sales_return (id, number, trans_date, customer_no, total_amount) VALUES (4, 'RJN/12', '05/12/2026', 'C-T2-PB', 33)`);
    assert.deepEqual([galat(await k.terbitkan({ ...isi, ke: 2 }, ORANG, T)), galat(await k.terbitkan({ ...isi, ke: 3, catatan: "retur susulan masuk" }, ORANG, T)), galat(await k.terbitkan({ ...isi, ke: 2, catatan: "retur susulan masuk" }, ORANG, T))], ["CATATAN_KURANG", "SUDAH_TERBIT", "ok"]);
    const d = await k.daftarTerbitan("2026-12"), [baru, lama] = await Promise.all(d.map((x) => k.bacaTerbitan(x.id)));
    assert.deepEqual([d.map((x) => [x.ke, x.sampai]), lama!.isi.total.retur, baru!.isi.total.retur, lama!.definisi.find((x) => x.kode === "value")], [[[2, "2026-12-05"], [1, "2026-12-05"]], 20, 53, { kode: "value", versi: 1, status: "ditolak" }]);
    await assert.rejects(q("UPDATE kpi_terbitan SET isi = '{}'"));
    assert.equal(await k.bacaTerbitan(999999), null);
});
test("rencana harian: mutasi tengah bulan tidak mengubah tanggal lewat, malam terlewat diisi, JKS kosong tidak dicatat nol", { skip: pgSkip }, async () => {
    assert.deepEqual([await r.catatRencana("2026-12-03"), await r.catatRencana("2026-12-03")], [1, 0]); // pertama kali hanya kemarin (Rabu)
    await q("UPDATE jks_master SET is_active = true WHERE id = 'j4'");
    assert.equal(await r.catatRencana("2026-12-06"), 3); // 3, 4, 5 Desember
    await q("UPDATE jks_master SET is_active = false"); // JKS sedang diganti
    assert.equal(await r.catatRencana("2026-12-08"), 0);
    await q("UPDATE jks_master SET is_active = id <> 'j4'");
    const x = await r.bacaRencana(["S-A"], "2026-12-01", "2026-12-09"), u = (t: string) => { const { toko, terjadwal, target, perkiraan } = x.untuk("S-A", t); return [toko, terjadwal, target, perkiraan]; };
    assert.deepEqual(["2026-12-01", "2026-12-02", "2026-12-05", "2026-12-07", "2026-12-09"].map(u), [[3, 0, 500, true], [3, 1, 500, false], [4, 1, 1400, false], [3, 1, 500, true], [3, 1, 500, false]]);
    assert.deepEqual([x.tercatat("S-A").map((h) => h.toko), x.untuk("S-Z", "2026-12-02").toko], [[3, 4, 4, 4], 0]);
    await assert.rejects(q("INSERT INTO rencana_kunjungan_hari VALUES ('2026-12-01', 'S-A', 'P', 1, 2, 0)"), /rencana_kunjungan_hari_isi/);
});
test("corong kunjungan: Sabtu, libur, hari pengganti, luar rute, cek outlet, sumber order, dan transaksi tanpa kunjungan", { skip: pgSkip }, async () => {
    await q("DELETE FROM rencana_kunjungan_hari");
    const cek = (kunci: string, toko: string, tgl: string, status: string, x: Record<string, unknown> = {}) => q(`INSERT INTO ao_control_daily (id, sales_code, cust_code, principle, date, period_month, period_year, status, checkin_at, tujuan, order_ref, created_at, updated_at)
        VALUES ($1, 'S-A', $2, 'PRINSIP A', $3, 12, 2026, $4, now(), $5, $6, now(), now())`, [kunci, toko, tgl, status, x.tujuan ?? null, x.ref ?? null]);
    await cek("a1", "C-T1", "2026-12-01", "ordered");                          // Selasa, luar rute; berfaktur hari itu
    await cek("a2", "C-T3", "2026-12-02", "ordered", { ref: "websales:1" });    // Rabu, rute; berfaktur 4 Des
    await cek("a3", "C-T2", "2026-12-05", "ordered");                          // Sabtu, rute; hanya ada di Order Principal
    await cek("a4", "C-T3", "2026-12-09", "not_order", { tujuan: "cek_outlet" });
    await cek("a5", "C-T1", "2026-12-07", "ordered");                          // Senin, dikerjakan pengganti
    await cek("a6", "C-T4", "2026-12-03", "ordered");                      // luar rute; order dan fakturnya milik principal lain
    await cek("a7", "C-T8", "2026-11-28", "not_order");                        // bulan lalu: fakturnya awal bulan ini
    await q(`INSERT INTO principal_order_batch (id, principal, file_name, file_hash) VALUES ('b', 'PRINSIP A', 'a', 'a'), ('b2', 'PRINSIP B', 'b', 'b')`);
    await q(`INSERT INTO principal_order_line (batch_id, row_number, so_no, so_date, so_status, customer_no) VALUES ('b2', 1, 'SO3', '2026-12-03', 'APPROVED', 'C-T4-PB')`);
    await faktur("04/12/2026", "C-T4-PB", 101, "PRINSIP B", [["Z", 7, 7]]); await faktur("02/12/2026", "C-T8-PA", 101, "PRINSIP A", [["X", 8, 8]]);
    await q(`INSERT INTO kunjungan_luar_rute (id, sales_code, principle, tanggal, cust_code, cust_name, dibuat_oleh, dibatalkan_oleh, dibatalkan_pada) VALUES ('l1', 'S-A', 'PRINSIP A', '2026-12-01', 'C-T1', 'TOKO SATU', 'u', NULL, NULL), ('l3', 'S-A', 'PRINSIP A', '2026-12-03', 'C-T4', 'TOKO EMPAT', 'u', NULL, NULL), ('l2', 'S-A', 'PRINSIP A', '2026-12-02', 'C-T3', 'TOKO TIGA', 'u', 'u', now())`);
    await q(`INSERT INTO principal_order_line (batch_id, row_number, so_no, so_date, so_status, customer_no) VALUES ('b', 1, 'SO1', '2026-12-05', 'APPROVED', 'C-T2-PA'), ('b', 2, 'SO2', '2026-12-09', 'CANCELLED', 'C-T3-PA')`);
    await q(`INSERT INTO pengganti_kunjungan (id, sales_code, petugas_id, petugas_kode, petugas_nama, dari, sampai, alasan, dibuat_oleh, dicabut_oleh, dicabut_pada) VALUES ('p1', 'S-A', 'u', 'S-B', 'SALES B', '2026-12-07', '2026-12-12', 'sakit', 'u', 'u', '2026-12-08T03:00:00Z')`);
    await q(`INSERT INTO kalender_kerja (tanggal, principle, kerja, keterangan, dibuat_oleh) VALUES ('2026-12-09', 'PRINSIP A', false, 'libur tim', 'u')`);
    // Faktur Sales yang sama tanpa check-in 7 hari sebelumnya.
    await faktur("08/12/2026", "C-T2-PA", 101, "PRINSIP A", [["X", 5, 5]]); await faktur("09/12/2026", "C-T7-PA", 101, "PRINSIP A", [["X", 6, 6]]);
    for (const t of await o.tanggalBasi("2026-12-01", "2026-12-09")) await o.hitungHari(t);
    const a = (await s.kinerjaSales(["S-A"], "2026-12-09")).baris[0];
    // Terjadwal: Rabu 2 dan Sabtu 5 (Senin 7 milik pengganti, Rabu 9 libur tim); kunjungan di hari libur masuk luar jadwal.
    assert.deepEqual(a.kunjungan, { terjadwal: 2, terlaksana: 2, luarJadwal: 3, cekOutlet: 1, menghasilkanOrder: 4, ditemukan: 3, difakturkan: 3, tanpaKunjungan: 1, digantikan: { terjadwal: 1, terlaksana: 1 }, perkiraan: true });
    assert.equal(a.perubahan, null);
    // Retur toko yang difakturkan Sales ini: RJN 20 (bukan RSJ 500), sama dengan arti Retur di kamus. Retur divisi lain atas kode toko yang sama tidak ikut, dan di rekonsiliasi masuk divisinya sendiri.
    await q(`UPDATE sales_return SET number = 'RJN/2612/XA00011' WHERE id = 1`); await q(`INSERT INTO sales_return (id, number, trans_date, customer_no, total_amount) VALUES (5, 'RJN/2612/XB00001', '05/12/2026', 'C-T1-PA', 9000)`);
    assert.equal((await s.rincianSales(a, null, "2026-12-09", 0)).bukti.retur, 20);
    const rd = (await k.rekonsiliasi("2026-12", "2026-12-09"))!.baris, rt = (p: string) => rd.find((b) => b.principal === p)!.retur; assert.deepEqual([rt("PRINSIP A"), rt("PRINSIP B")], [20, 9033]);
    assert.deepEqual((await k.telusur({ periode: "2026-12", sampai: "2026-12-09", jenis: "retur", principal: "PRINSIP A", sales: "", toko: "" }, "2026-12-09")).baris.map((x) => x.kode), ["RJN/2612/XA00011"]);
    await q(`DELETE FROM sales_return WHERE id = 5`);
    await q(`INSERT INTO rencana_kunjungan_hari (tanggal, sales_code, principle, toko, terjadwal, target) VALUES ('2026-12-04', 'S-A', 'PRINSIP A', 2, 0, 300)`);
    assert.deepEqual((await s.kinerjaSales(["S-A"], "2026-12-09")).baris[0].perubahan, { sejak: "2026-12-09", toko: [2, 3], target: [300, 500] });
});
