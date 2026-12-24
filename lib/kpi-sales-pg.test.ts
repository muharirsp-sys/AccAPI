/* Pengganti sementara, KPI Sales, kalender, usulan frekuensi, Beranda Sales (owner 22 Des 2026; 0057) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi):
 * skema sekali-pakai, data rekaan. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["sales_profile", "jks_master", "ao_control_daily", "kunjungan_luar_rute", "noo_toko", "toko_koordinat", "customer", "branch", "accurate_employee", "sales_invoice", "sales_return",
    "item", "item_super", "sales_targets", "no_order_reason", "tawaran_item_super", "stok_toko_kunjungan", "merchandising_check", "promo_rule", "principal_order_line", "principal_order_batch"];
const skema = `uji_kpi_${randomUUID().slice(0, 8)}`;
const T = "2026-12-22"; // Selasa
let admin: Pool, pool: Pool;
let pg: typeof import("./form-kontrol/pengganti-db.ts"), kpi: typeof import("./kpi-sales-db.ts"), bs: typeof import("./form-kontrol/beranda-sales.ts"), sc: typeof import("./form-kontrol/scope.ts"), fk: typeof import("./form-kontrol/db.ts"), pl: typeof import("./form-kontrol/peluang-db.ts"), rt: typeof import("./form-kontrol/retur-db.ts");

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) if ((await admin.query("SELECT to_regclass($1) r", [`public.${t}`])).rows[0].r) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
        const w = await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t]);
        for (const { k } of w.rows) if (k !== "id") await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const u = new URL(PG_URL); u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 3 });
    for (const f of ["0051_cabang_faktur", "0052_tagih_pembayaran", "0055_item_super_accurate", "0056_kunjungan_stok_retur", "0057_sales_lapangan", "0061_kamus_kpi", "0062_pusat_barang", "0064_pelanggan_360"]) await pool.query(await readFile(new URL(`../db/migrations/${f}.sql`, import.meta.url), "utf8"));
    await pool.query(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'CUSSONS', false, false)`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended) VALUES (101, 'S-A', 'SALES A', 1, true, false), (102, 'S-B', 'SALES B', 1, true, false), (103, 'S-C', 'SALES C', 1, true, false)`);
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, spv_name, accurate_linked, created_at, updated_at) VALUES ('p1', 'u1', 'S-A', 'SALES A', 'SPV X', true, now(), now()),
        ('p2', 'u2', 'S-B', 'SALES B', 'SPV X', true, now(), now()), ('p3', 'u3', 'S-C', 'SALES C', 'SPV Y', true, now(), now())`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name, branch_id, branch_name, suspended) VALUES (11, 'C-A1-CS', 'TOKO SATU', 1, 'CUSSONS', false), (12, 'C-A2-CS', 'TOKO DUA', 1, 'CUSSONS', false)`);
    // C-A1 Selasa 1x sebulan tetapi beli tiap 7 hari; C-A2 Rabu.
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, visit_frequency, is_active, created_at, updated_at) VALUES
        ('j1', 'S-A', 'SALES A', 'C-A1', 'TOKO SATU', 'Selasa', 'all', 'CUSSONS', 1, true, now(), now()), ('j2', 'S-A', 'SALES A', 'C-A2', 'TOKO DUA', 'Rabu', 'all', 'CUSSONS', 4, true, now(), now())`);
    await pool.query(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ('2026-11-24', 'CUSSONS', 101, 'C-A1-CS', 'X', 100, 1, 1), ('2026-12-01', 'CUSSONS', 101, 'C-A1-CS', 'X', 100, 1, 1),
        ('2026-12-08', 'CUSSONS', 101, 'C-A1-CS', 'X', 100, 1, 1), ('2026-12-15', 'CUSSONS', 101, 'C-A1-CS', 'X', 60, 1, 1), ('2026-12-15', 'CUSSONS', 101, 'C-A1-CS', 'Y', 40, 1, 1), ('2026-12-10', 'CUSSONS', 102, 'C-A2-CS', 'X', 900, 1, 1)`);
    await pool.query(`INSERT INTO omzet_hari_status VALUES ('2026-12-21', 1, 0, 'x', now())`);
    await pool.query(`INSERT INTO sales_targets (id, sales_code, principle, branch, period_month, period_year, target_value, target_ao, target_ec) VALUES ('t1', 'S-A', 'PT CUSSONS', 'X', 12, 2026, 1000, 2, 4)`);
    process.env.DATABASE_URL = u.toString();
    pg = await import("./form-kontrol/pengganti-db.ts"); kpi = await import("./kpi-sales-db.ts"); bs = await import("./form-kontrol/beranda-sales.ts"); sc = await import("./form-kontrol/scope.ts"); fk = await import("./form-kontrol/db.ts"); pl = await import("./form-kontrol/peluang-db.ts"); rt = await import("./form-kontrol/retur-db.ts");
});
after(async () => {
    if (!PG_URL) return;
    await (await import("./db.ts")).pool?.end?.();
    await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end();
});
const kode = (r: object) => ("galat" in r ? (r.galat as { kode: string }).kode : "ok");
const isi = { salesCode: "S-A", petugasKode: "S-B", dari: T, sampai: "2026-12-24", alasan: "sakit", cakupan: ["S-A", "S-B"], oleh: "spv", hariIni: T };

test("pengganti: tim, masa, tumpang tindih, akses hanya selama masa, dan dicabut", { skip: pgSkip }, async () => {
    assert.equal(kode(await pg.tugaskanPengganti({ ...isi, petugasKode: "S-C" })), "DI_LUAR_TIM");
    assert.equal(kode(await pg.tugaskanPengganti({ ...isi, dari: "2026-12-21" })), "TANGGAL_LEWAT");
    assert.equal(kode(await pg.tugaskanPengganti({ ...isi, sampai: "2027-01-30" })), "MASA_TIDAK_VALID");
    assert.equal(kode(await pg.tugaskanPengganti({ ...isi, petugasKode: "S-A" })), "PETUGAS_TIDAK_VALID");
    // Dua SPV menekan Tugaskan bersamaan: tepat satu yang tersimpan.
    const dua = await Promise.all([pg.tugaskanPengganti(isi), pg.tugaskanPengganti({ ...isi, cakupan: null })]);
    assert.deepEqual(dua.map(kode).sort(), ["SUDAH_DIGANTIKAN", "ok"]);
    assert.equal(kode(await pg.tugaskanPengganti({ ...isi, salesCode: "S-B", petugasKode: "S-A" })), "PETUGAS_BERHALANGAN");
    assert.deepEqual(await pg.penggantiAktif("u2", T), [{ salesCode: "S-A", salesName: "SALES A", dari: T, sampai: "2026-12-24", principles: ["CUSSONS"] }]);
    assert.deepEqual([(await pg.penggantiAktif("u2", "2026-12-25")).length, (await pg.penggantiAktif("u1", T)).length], [0, 0]);
    const petugas = { role: "salesman", salesCode: "S-B", allowedSalesCodes: ["S-B"], menggantikan: await pg.penggantiAktif("u2", T) };
    assert.deepEqual([await sc.divisiSalesSah(petugas, "S-A", "CUSSONS"), sc.canAccessSales(petugas, "S-A"), await sc.divisiSalesSah({ ...petugas, menggantikan: [] }, "S-A", "CUSSONS")], [true, false, false]);
    // Hanya tanggal di dalam masa tugas: riwayat kunjungan lama Sales asal tetap tertutup.
    assert.deepEqual(await Promise.all(["2026-12-21", T, "2026-12-25"].map((t) => sc.divisiSalesSah(petugas, "S-A", "CUSSONS", t))), [false, true, false]);
    const c = await fk.saveCheckin({ salesCode: "S-A", custCode: "C-A1", principle: "CUSSONS", date: T, photoUrl: "/x.jpg", petugas: { id: "u2", nama: "SALES B" } });
    assert.equal(kode(c), "ok");
    const [d] = await pg.daftarPengganti(["S-A"], T);
    assert.deepEqual([d.petugasNama, d.kunjungan], ["SALES B", 1]);
    assert.deepEqual([kode(await pg.cabutPengganti(d.id, ["S-C"], "x")), kode(await pg.cabutPengganti(d.id, ["S-A"], "spv")), kode(await pg.cabutPengganti(d.id, null, "spv"))], ["PENGGANTIAN_TIDAK_ADA", "ok", "PENGGANTIAN_TIDAK_ADA"]);
    assert.equal((await pg.penggantiAktif("u2", T)).length, 0);
});
test("KPI: AO toko berbeda, EC toko x tanggal, target kosong bukan nol, kunjungan dipisah, kalender menggeser laju", { skip: pgSkip }, async () => {
    const k = await kpi.kinerjaSales(null, T), a = k.baris.find((b) => b.salesCode === "S-A")!, b = k.baris.find((x) => x.salesCode === "S-B")!;
    assert.deepEqual([a.nyata, a.target, k.sampai, k.hari], [{ value: 300, ao: 1, ec: 3 }, { value: 1000, ao: 2, ec: 4 }, "2026-12-21", { lewat: 18, total: 26 }]);
    assert.deepEqual([b.nyata.value, b.target.value, b.status.value, b.diagnosis], [900, null, "belum", null]);
    // Tanpa target resmi: Value = jumlah target toko JKS aktif; target resmi tetap menang.
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, minggu_pattern, principle, visit_frequency, is_active, target_toko, created_at, updated_at) VALUES
        ('jt1', 'S-B', 'SALES B', 'T1', 'T', 'all', 'CUSSONS', 1, true, 700, now(), now()), ('jt2', 'S-B', 'SALES B', 'T2', 'T', 'all', 'CUSSONS', 1, true, 300, now(), now()),
        ('jt3', 'S-B', 'SALES B', 'T3', 'T', 'all', 'CUSSONS', 1, false, 9999, now(), now()), ('jt4', 'S-A', 'SALES A', 'T4', 'T', 'all', 'CUSSONS', 1, true, 5, now(), now())`);
    assert.deepEqual((await kpi.kinerjaSales(["S-A", "S-B"], T)).baris.map((x) => [x.target, x.targetJks]), [[{ value: 1000, ao: 2, ec: 4 }, false], [{ value: 1000, ao: null, ec: null }, true]]);
    await pool.query(`DELETE FROM jks_master WHERE id LIKE 'jt%'`);
    assert.equal(a.diagnosis?.pola, "RRT");
    assert.deepEqual(a.kunjungan, { terjadwal: 0, terlaksana: 0, luarJadwal: 0, cekOutlet: 0, menghasilkanOrder: 0, ditemukan: 0, difakturkan: 0, tanpaKunjungan: 0, digantikan: { terjadwal: 1, terlaksana: 1 }, perkiraan: false }); // satu-satunya check-in milik pengganti (Q398)
    assert.equal(k.baris.some((x) => x.salesCode === "S-C"), false);
    // Disaring di basis data = angka yang sama dengan bacaan semua Sales; Sales lain tidak ikut.
    assert.deepEqual((await kpi.kinerjaSales(["S-A"], T)).baris, [a]);
    assert.deepEqual((await kpi.kinerjaSales(["S-A"], T, true)).baris, [{ ...a, kunjungan: null, perubahan: null }]);
    assert.equal(kode(await kpi.tambahKalender({ tanggal: "2026-12-26", principle: "", kerja: false, keterangan: "cuti bersama", oleh: "x" })), "ok");
    assert.equal((await kpi.kinerjaSales(["S-A"], T)).hari.total, 25);
    // Faktur hari ini langsung menambah Value, AO, dan EC; laju, hari kerja, dan banding bulan lalu tetap berhenti di hari yang sudah selesai.
    const tuntas = (await kpi.kinerjaSales(["S-A"], T)).baris[0];
    await pool.query(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ('${T}', 'CUSSONS', 101, 'C-A2-CS', 'X', 500, 1, 1)`); await pool.query(`INSERT INTO omzet_hari_status VALUES ('${T}', 1, 0, 'x', '${T}T06:10:00Z')`);
    const kini = await kpi.kinerjaSales(["S-A"], T), kb = kini.baris[0];
    assert.deepEqual([kini.sampai, kini.jam, kini.tuntas, kb.nyata, kb.nyataTuntas], [T, "14.10", "2026-12-21", { value: 800, ao: 2, ec: 4 }, { value: 300, ao: 1, ec: 3 }]);
    assert.deepEqual([kb.laju, kb.status, kb.hari], [tuntas.laju, tuntas.status, tuntas.hari]);
    await pool.query(`DELETE FROM omzet_barang_hari WHERE tanggal = '${T}'`); await pool.query(`DELETE FROM omzet_hari_status WHERE tanggal = '${T}'`);
    const r = await kpi.rincianSales(a, 900, T, 0);
    assert.deepEqual(r.temuan.map((t) => t.kode), ["repeat", "tim"]);
    assert.deepEqual(r.frekuensi.map((f) => [f.custCode, f.sekarang, f.usulan, f.putusan]), [["C-A1", 1, 4, null]]);
    const p = { salesCode: "S-A", custCode: "C-A1", principle: "CUSSONS", putusan: "disetujui", catatan: "", oleh: "spv", hariIni: T };
    assert.deepEqual([kode(await kpi.putuskanFrekuensi({ ...p, custCode: "C-A2" })), kode(await kpi.putuskanFrekuensi({ ...p, putusan: "ditolak" })), kode(await kpi.putuskanFrekuensi(p)), kode(await kpi.putuskanFrekuensi(p))],
        ["USULAN_BERUBAH", "ALASAN_KOSONG", "ok", "SUDAH_DIPUTUS"]);
});
test("beranda: rute hari ini, rute hari kerja berikutnya, dan target", { skip: pgSkip }, async () => {
    const d = await bs.muatBeranda({ salesCode: "S-A", salesName: "SALES A", menggantikan: [] }, T);
    assert.deepEqual([d.hariIni.total, d.hariIni.dikunjungi, d.berikutnya.map((t) => t.custCode), d.besok.tanggal, d.besok.toko.map((t) => t.custCode)], [1, 1, ["C-A1"], "2026-12-23", ["C-A2"]]);
    assert.deepEqual([d.berikutnya[0].repeat, d.berikutnya[0].terakhirBeli, d.target?.target.value], [true, "2026-12-15", 1000]);
    const e = await bs.muatBeranda({ salesCode: "S-B", salesName: "SALES B", menggantikan: [{ salesCode: "S-A", salesName: "SALES A", dari: T, sampai: T, principles: ["CUSSONS"] }] }, T);
    assert.deepEqual([e.hariIni.total, e.besok.toko.length], [1, 0]); // masa pengganti habis hari ini: rute besok tidak disiapkan
});
test("peluang: grup toko sah, pemilik jelas ke Sales, tanpa pemilik ke BD, akses, dan berhasil hanya dari faktur", { skip: pgSkip }, async () => {
    // Tiga cabang; enam toko membeli ketiganya. G1 tidak membeli KINO (JKS S-K), G2 tidak membeli KINO (tanpa pemilik), G3 namanya berbeda antarcabang.
    await pool.query(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (2, 'KINO', false, false), (3, 'URC', false, false)`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended) VALUES (201, 'S-K', 'SALES K', 2, true, false)`);
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, spv_name, accurate_linked, created_at, updated_at) VALUES ('p9', 'u9', 'S-K', 'SALES K', 'SPV Z', true, now(), now())`);
    const toko = [...["H1", "H2", "H3", "H4", "H5", "H6"].map((k) => [k, true] as const), ["G1", false] as const, ["G2", false] as const, ["G3", false] as const];
    let id = 500;
    for (const [k, kino] of toko) for (const [cab, nama, akhir] of [[1, "CUSSONS", "CS"], [2, "KINO", "KN"], [3, "URC", "UR"]] as const) {
        await pool.query(`INSERT INTO customer (id, "customerNo", name, branch_id, branch_name, category_name, suspended) VALUES ($1, $2, $3, $4, $5, 'TT', false)`, [id++, `C-${k}-${akhir}`, k === "G3" && cab === 3 ? "TOKO LAIN" : `Toko ${k}`, cab, nama]);
        if (cab !== 2 || kino) await pool.query(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) SELECT d::date, $1, 999, $2, 'X', 500, 1, 1 FROM generate_series('2026-11-02'::date, '2026-12-07'::date, '7 days') d`, [nama, `C-${k}-${akhir}`]);
    }
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, visit_frequency, is_active, created_at, updated_at) VALUES ('j9', 'S-K', 'SALES K', 'C-G1', 'TOKO G1', 'Senin', 'all', 'KINO', 4, true, now(), now())`);
    await pool.query(`INSERT INTO item_super (id, principle, channel, sales_code, kode_barang, nama_barang, peringkat, periode, diunggah_oleh) VALUES ('i1', 'KINO', 'GT', '', 'KN-1', 'SAMPO', 1, '2026-06..2026-11', 'jadwal')`);
    const siang = new Date(Date.parse(`${T}T04:00:00Z`)).toISOString();
    assert.deepEqual(await pl.segarkanPeluang(T), { baru: 2, berhasil: 0 });
    assert.deepEqual(await pl.segarkanPeluang(T), { baru: 0, berhasil: 0 }); // sekali per bulan
    await pool.query(`UPDATE peluang_jual SET dibuat_pada = $1`, [siang]);
    const semua = await pl.daftarPeluang(null, T);
    assert.deepEqual(semua.map((p) => [p.kodeToko, p.principle, p.status, p.salesCode, p.barang[0].nama]), [["C-G2", "KINO", "menunggu_bd", null, "SAMPO"], ["C-G1", "KINO", "diteruskan", "S-K", "SAMPO"]]);
    assert.doesNotMatch(JSON.stringify(semua), /CUSSONS|URC|500/);
    assert.deepEqual([(await pl.daftarPeluang(["S-K"], T)).length, (await pl.daftarPeluang(["S-A"], T)).length, (await pl.daftarPeluang([], T)).length], [1, 0, 0]);
    const [g2, g1] = semua, u = (x: object) => pl.ubahPeluang({ id: g1.id, status: "ditawarkan", salesCode: "", catatan: "", oleh: "u", kode: ["S-K"], ...x }).then(kode);
    assert.equal(await u({ kode: ["S-A"] }), "PELUANG_BERUBAH");
    assert.equal(await u({ id: g2.id, status: "diteruskan", salesCode: "S-K" }), "FORBIDDEN");
    assert.equal(await u({ id: g2.id, status: "diteruskan", salesCode: "S-A", kode: null }), "SALES_TIDAK_VALID"); // Sales principal lain
    assert.equal(await u({ id: g2.id, status: "diteruskan", salesCode: "S-K", kode: null }), "ok");
    assert.equal(await u({ status: "berhasil" }), "STATUS_TIDAK_VALID"); // tidak bisa diakui sendiri
    assert.equal(await u({ status: "ditolak" }), "ALASAN_KOSONG");
    assert.equal(await u({}), "ok");
    assert.equal(await u({ id: g2.id, status: "ditolak", catatan: "masih ada stok" }), "ok");
    await pool.query(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ('${T}', 'URC', 201, 'C-G1-KN', 'X', 50, 1, 1)`);
    assert.deepEqual(await pl.segarkanPeluang(T, true), { baru: 0, berhasil: 0 }); // yang ditolak tidak ditawarkan ulang; faktur principal lain bukan keberhasilan
    await pool.query(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ('${T}', 'KINO', 201, 'C-G1-KN', 'KN-1', 50, 1, 1)`);
    assert.equal((await pl.segarkanPeluang(T)).berhasil, 1);
    assert.deepEqual((await pl.daftarPeluang(null, T)).map((p) => p.status), ["berhasil", "ditolak"]);
});
test("alasan perlu dicek: kueri 30 hari dalam cakupan", { skip: pgSkip }, async () => {
    for (const n of [1, 2, 3]) await pool.query(`INSERT INTO ao_control_daily (id, sales_code, cust_code, principle, date, period_month, period_year, status, no_order_reason_code, created_at, updated_at) VALUES ($1, 'S-C', $2, 'CUSSONS', '2026-12-20', 12, 2026, 'not_order', 'R15', now(), now())`, [`r${n}`, `C-R${n}`]);
    assert.deepEqual((await rt.alasanPerluDicek(null, T)).map((a) => [a.salesCode, a.jenis]), [["S-C", "Banyak toko tutup di satu hari"]]);
    assert.deepEqual(await rt.alasanPerluDicek(["S-A"], T), []);
});
