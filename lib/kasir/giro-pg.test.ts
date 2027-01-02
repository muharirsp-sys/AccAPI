/* Tujuan: uji P0.4 tahap 4A (owner 22 Des 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi); skema sekali-pakai per uji (pola kasus-pg.test.ts).
 * Dari tabel sampai jawaban: tiga sumber jadi satu lembar, penandaan berizin, klik ganda dan dua petugas serentak = satu kejadian, giro ditolak
 * membuat kasus Incaso berisi notanya (bukan bagian hari Kasir), batal menutup kasus, pelunasan yang dibatalkan, giro_event append-only, dan
 * nomor cek lama dibaca ulang. Tanpa env dilewati.
 * Caller: npm run test:pg. Dependensi: ./baca-pelunasan, ./giro-db, pg. Main Functions: - (kasus uji). Side Effects: membuat dan menghapus skema sementara. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { tokoPg } from "./baca-pelunasan.ts";
import { daftarGiro, tandaiGiro, tanggalBacaGiro, uraiTandai } from "./giro-db.ts";
import { GalatKasir, type DepsHari } from "./hari.ts";
import { daftarKasus, tanggalKasusTerbuka, tindakKasus } from "./kasus-db.ts";
import { muatKasus } from "./kasus.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const DB = "DB-UJI";
const H = "2026-12-22";
const JAM = new Date(`${H}T10:00:00+08:00`);
const KASIR = new Set(["kasir.view", "kasir.catat"]), FINANCE = new Set(["finance.view", "finance.update"]), INCASO = new Set(["pelunasan.kirim"]);
const ALASAN = "Saldo giro tidak cukup menurut bank";
const galat = (kode: string) => (e: unknown) => e instanceof GalatKasir && e.kode === kode;

async function denganSkema(fn: (pool: Pool) => Promise<void>) {
    const skema = `uji_giro_${randomUUID().slice(0, 8)}`;
    const admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    const url = new URL(PG_URL);
    url.searchParams.set("options", `-c search_path=${skema}`);
    const pool = new Pool({ connectionString: url.toString(), max: 6 });
    try {
        await pool.query(await readFile(new URL("../../docs/handover/DDL_K1A.sql", import.meta.url), "utf8"));
        const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sql: string }[] };
        for (const nama of ["kasir_pelunasan_baca (status baca K1b)", "kasir_setoran giro (K2a)", "kasir tiga sumber", "daftar giro"]) await pool.query(migrations.find((m) => m.nama === nama)!.sql);
        await pool.query(`
            CREATE TABLE ao_control_daily (id text PRIMARY KEY, sales_code text NOT NULL, cust_code text NOT NULL, date text NOT NULL, tagih_status text, tagih_cara text,
                tagih_nominal numeric(18,2), tagih_nota jsonb, tagih_pembayaran jsonb, tagih_giro_nomor text, tagih_giro_jatuh_tempo date);
            CREATE TABLE kalender_kerja (id bigserial PRIMARY KEY, tanggal date NOT NULL, principle text NOT NULL DEFAULT '', kerja boolean NOT NULL, keterangan text NOT NULL);
            CREATE TABLE accurate_employee (id bigint PRIMARY KEY, number text NOT NULL DEFAULT '', name text NOT NULL DEFAULT '');
            CREATE TABLE sales_invoice (id bigint PRIMARY KEY, customer_name text);
            INSERT INTO accurate_employee (id, number, name) VALUES (1, 'KDA', 'SALES KDA');
            INSERT INTO sales_invoice (id, customer_name) VALUES (901, 'TOKO CONTOH A'), (902, 'TOKO CONTOH A');`);
        await fn(pool);
    } finally {
        await pool.end();
        await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
        await admin.end();
    }
}
const depsUji = (pool: Pool): DepsHari => ({ db: drizzle(pool), sekarang: () => JAM, databaseId: async () => DB, nama: async (ids) => new Map(ids.map((i) => [i, `Nama ${i}`])), jeda: async () => undefined });
async function bg(pool: Pool, id: number, rupiah: number, fakturId: number, chequeNo: string | null, o: { tanggal?: string; cek?: string | null } = {}) {
    const tanggal = o.tanggal ?? "2026-12-05";
    await pool.query(`INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, metode, cheque_amount, last_update, cheque_no, cheque_date) VALUES ($1, $2, $3, $4, 'BANK_CHEQUE', $5, 'x', $6, $7)`,
        [DB, id, `110104.2026.12.${id}`, tanggal, rupiah, chequeNo, o.cek === undefined ? tanggal : o.cek]);
    await pool.query(`INSERT INTO kasir_pelunasan_faktur (database_id, pelunasan_id, faktur_id, nomor_faktur, master_salesman_id, invoice_payment) VALUES ($1, $2, $3, $4, 1, $5)`,
        [DB, id, fakturId, `INV/${fakturId}`, rupiah]);
}
const siapkan = async (pool: Pool) => {
    await bg(pool, 1, 2_000_000, 901, "BG BCA ZX 100200 (5,000,000) 15/12");
    await bg(pool, 2, 3_000_000, 902, "ZX100200");
    await pool.query(`INSERT INTO ao_control_daily (id, sales_code, cust_code, date, tagih_status, tagih_cara, tagih_nominal, tagih_nota, tagih_pembayaran, tagih_giro_nomor, tagih_giro_jatuh_tempo)
        VALUES ('a1', 'KDA', 'C-A1', '2026-12-04', 'tertagih', 'giro', 5000000, '[]', '[{"id":"k1","cara":"giro","nominal":5000000,"giroNomor":"100200","giroJatuhTempo":"2026-12-15"}]', '100200', '2026-12-15')`);
    await pool.query(`INSERT INTO kasir_setoran (tanggal, salesman_kode, revisi, tunai, transfer, giro, no_form_kasir, giro_nomor, giro_jatuh_tempo, dicatat_oleh)
        VALUES ('2026-12-05', 'KDA', 1, 0, 0, 5000000, 'FK-1', 'ZX-100200', '2026-12-15', 'u-kasir')`);
};
const tandai = (pool: Pool, aksi: string, dasar: number, izin: ReadonlySet<string>, o: Record<string, unknown> = {}, oleh = "u-1") =>
    tandaiGiro(uraiTandai({ kunci: "ZX100200", aksi, tanggal: "2026-12-16", bank: aksi === "disetor" ? "BRI" : null, alasan: ALASAN, dasar, ...o }, JAM), oleh, izin, depsUji(pool));
const satu = async (pool: Pool, izin: ReadonlySet<string> = FINANCE) => {
    const d = await daftarGiro(izin, depsUji(pool));
    assert.equal(d.lembar.length, 1);
    return d.lembar[0];
};

test("PG giro: tiga sumber = satu lembar; disetor (Kasir) -> cair (Finance) -> batal; izin, dasar basi, klik ganda serentak = satu kejadian", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        await siapkan(pool);
        let l = await satu(pool, KASIR);
        assert.deepEqual([l.kunci, l.nominal, l.jatuhTempo, l.status, l.lewat, l.periksa, l.pelunasan.map((p) => p.faktur[0].pelanggan), l.sales[0].toko, l.sales[0].nama, l.kasir[0].nilai, l.aksi],
            ["ZX100200", "5000000.00", "2026-12-15", "diterima", true, [], ["TOKO CONTOH A", "TOKO CONTOH A"], "C-A1", "SALES KDA", "5000000.00", ["disetor"]]);
        await assert.rejects(tandai(pool, "cair", 0, KASIR), galat("TIDAK_DIIZINKAN"));
        await assert.rejects(tandai(pool, "batal", 0, FINANCE), galat("AKSI_TIDAK_SAH"));
        await assert.rejects(tandai(pool, "disetor", 0, KASIR, { kunci: "ZZ1" }), galat("TIDAK_ADA"));
        const serentak = await Promise.allSettled([tandai(pool, "disetor", 0, KASIR), tandai(pool, "disetor", 0, KASIR), tandai(pool, "cair", 0, FINANCE)]);
        assert.equal(serentak.filter((r) => r.status === "fulfilled").length, 1);
        assert.ok(serentak.every((r) => r.status === "fulfilled" || galat("STATUS_BERUBAH")(r.reason)));
        assert.equal((await pool.query("SELECT count(*)::int AS n FROM giro_event")).rows[0].n, 1);
        l = await satu(pool);
        if (l.status === "cair") { await tandai(pool, "batal", l.dasar, FINANCE); l = await satu(pool); await tandai(pool, "disetor", l.dasar, KASIR); l = await satu(pool); }
        assert.deepEqual([l.status, l.aksi], ["disetor", ["cair", "ditolak"]], "batal penyetoran = Kasir");
        await assert.rejects(tandai(pool, "cair", l.dasar, FINANCE, { tanggal: "2026-12-10" }), galat("INPUT_SALAH"), "cair sebelum disetor");
        await tandai(pool, "cair", l.dasar, FINANCE);
        l = await satu(pool);
        assert.deepEqual([l.status, l.lewat, l.event.at(-1)?.oleh], ["cair", false, "Nama u-1"]);
        await assert.rejects(tandai(pool, "batal", l.dasar, KASIR), galat("TIDAK_DIIZINKAN"));
        await tandai(pool, "batal", l.dasar, FINANCE);
        assert.equal((await satu(pool)).status, "disetor");
        for (const q of ["UPDATE giro_event SET bank = 'BCA'", "DELETE FROM giro_event", "TRUNCATE giro_event"]) await assert.rejects(pool.query(q), /append-only/, q);
    });
});

test("PG giro ditolak: kasus Incaso berisi nota, tidak masuk kasus hari Kasir; pelunasan dibatalkan terlihat; batal menutup kasus; tolak lagi = kasus baru", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        await siapkan(pool);
        const deps = depsUji(pool);
        const { kasus } = await tandai(pool, "ditolak", 0, FINANCE);
        assert.equal(kasus, "KASUS-2026-00001");
        let l = await satu(pool);
        assert.deepEqual([l.status, l.kasus, l.belumDibatalkan, l.aksi], ["ditolak", kasus, ["110104.2026.12.1", "110104.2026.12.2"], ["batal"]]);
        const k = (await daftarKasus(INCASO, deps)).kasus[0];
        assert.deepEqual([k.jenis, k.pic, k.nominal, k.orang, k.tanggal, k.bolehTindak, k.rincian.penjelasan], ["giro_ditolak", "incaso", "5000000.00", "KDA", "2026-12-16", true, ALASAN]);
        assert.deepEqual((k.rincian.pelunasan as { faktur: { nomor: string }[] }[]).map((p) => p.faktur[0].nomor), ["INV/901", "INV/902"]);
        assert.deepEqual([await muatKasus(deps.db, "2026-12-16", DB), await tanggalKasusTerbuka(DB, H, 14, deps)], [[], []], "bukan selisih hari Kasir: Tutup dan cron kasus tidak menyentuhnya");
        assert.deepEqual(await tanggalBacaGiro(DB, "2026-12-08", 14, deps), ["2026-12-05"], "tanggal pelunasannya dibaca ulang malam selama kasus terbuka");
        await pool.query("DELETE FROM kasir_pelunasan WHERE pelunasan_id = 1");
        l = await satu(pool);
        assert.deepEqual([l.belumDibatalkan, l.pelunasan.length], [["110104.2026.12.2"], 2], "isi saat ditolak tetap terbaca");
        await tandai(pool, "batal", l.dasar, FINANCE);
        assert.deepEqual([(await satu(pool)).status, (await daftarKasus(INCASO, deps)).kasus[0].selesai], ["diterima", true]);
        await tandai(pool, "ditolak", (await satu(pool)).dasar, FINANCE);
        const terbuka = (await daftarKasus(INCASO, deps)).kasus.filter((x) => !x.selesai);
        assert.deepEqual(terbuka.map((x) => x.nomor), ["KASUS-2026-00002"]);
        await tindakKasus({ id: terbuka[0].id, aksi: "selesai", alasan: "Pelunasan sudah dibatalkan Incaso" }, "u-incaso", INCASO, deps);
        assert.deepEqual(await tanggalBacaGiro(DB, "2026-12-08", 14, deps), ["2026-12-05"], "Incaso lebih dulu menyelesaikan kasus: pembatalan di Accurate tetap dipantau");
        await tandai(pool, "batal", (await satu(pool)).dasar, FINANCE); // kasus sudah selesai: tidak gagal
    });
});

test("PG giro: Sales menulis dua nomor sekaligus tanpa pelunasan tetap bisa ditolak (kasus bertanda nilai tidak pasti); batal sesudah nomor dilengkapi serinya", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const deps = depsUji(pool);
        const lapor = (id: string, nomor: string) => pool.query(`INSERT INTO ao_control_daily (id, sales_code, cust_code, date, tagih_status, tagih_cara, tagih_nominal, tagih_nota, tagih_giro_nomor, tagih_giro_jatuh_tempo)
            VALUES ($1, 'KDA', $1, '2026-12-04', 'tertagih', 'giro', 3000000, '[]', $2, '2026-12-15')`, [id, nomor]);
        await lapor("t1", "ZX500601, ZX500602");
        const { kasus } = await tandai(pool, "ditolak", 0, FINANCE, { kunci: "ZX500601" });
        const k = (await daftarKasus(INCASO, deps)).kasus.find((x) => x.nomor === kasus)!;
        assert.deepEqual([k.nominal, k.rincian.nominalPasti], ["3000000.00", false]);
        await lapor("t2", "300400");
        await tandai(pool, "ditolak", 0, FINANCE, { kunci: "300400" });
        await bg(pool, 9, 3_000_000, 901, "ZY 300400");
        const cari = async () => (await daftarGiro(FINANCE, deps)).lembar.find((x) => x.kunci === "ZY300400")!;
        assert.equal((await cari()).status, "ditolak");
        await tandai(pool, "batal", (await cari()).dasar, FINANCE, { kunci: "ZY300400" });
        assert.equal((await cari()).status, "diterima");
        assert.deepEqual((await pool.query("SELECT kunci, jenis FROM giro_event WHERE kunci LIKE '%300400' ORDER BY id")).rows, [{ kunci: "300400", jenis: "ditolak" }, { kunci: "300400", jenis: "batal" }]);
    });
});

test("PG giro: nomor cek lama dibaca ulang (cache null hanya BANK_CHEQUE tanpa tanggal cek); ditolak tanpa sesi / isian salah", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const deps = depsUji(pool);
        await bg(pool, 1, 1_000_000, 901, null, { cek: null });
        await bg(pool, 2, 1_000_000, 902, "ZX100200");
        await pool.query(`INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, metode, cheque_amount, last_update) VALUES ($1, 3, 'SR/3', '2026-12-05', 'CASH_OTHER', 1, 'x')`, [DB]);
        assert.deepEqual([...await tokoPg(drizzle(pool)).cache(DB, "2026-12-05")].sort(), [[1, null], [2, "x"], [3, "x"]]);
        assert.deepEqual([await tanggalBacaGiro(DB, "2026-12-08", 14, deps), await tanggalBacaGiro(DB, "2026-12-05", 14, deps)], [["2026-12-05"], []]);
        assert.equal((await daftarGiro(FINANCE, deps)).belumDibaca, 1);
        await assert.rejects(tandaiGiro(uraiTandai({ kunci: "ZX100200", aksi: "cair", tanggal: H, dasar: 0 }, JAM), "u", FINANCE, { ...deps, databaseId: async () => "" }), galat("SESI_SINKRON"));
        for (const o of [{ aksi: "hapus" }, { tanggal: "2026-12-23" }, { tanggal: "" }, { aksi: "disetor", bank: "X" }, { aksi: "ditolak", alasan: "pendek" }, { dasar: -1 }, { kunci: "" }]) {
            assert.throws(() => uraiTandai({ kunci: "ZX100200", aksi: "cair", tanggal: H, dasar: 0, ...o }, JAM), galat("INPUT_SALAH"), JSON.stringify(o));
        }
    });
});

test("PG giro: Kasir menandai lembar yang belakangan bernomor sama = kunci baru; penolakan Finance dan kasusnya tetap", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const deps = depsUji(pool);
        await pool.query(`INSERT INTO ao_control_daily (id, sales_code, cust_code, date, tagih_status, tagih_cara, tagih_nominal, tagih_nota, tagih_giro_nomor, tagih_giro_jatuh_tempo)
            VALUES ('t1', 'KDA', 'C-A1', '2026-12-04', 'tertagih', 'giro', 3000000, '[]', '700800', '2026-12-15')`);
        await bg(pool, 9, 3_000_000, 901, "BG BCA 700800");
        await tandai(pool, "ditolak", 0, FINANCE, { kunci: "700800" });
        await bg(pool, 10, 2_000_000, 902, "BG BRI 700800");
        await tandai(pool, "disetor", 0, KASIR, { kunci: "700800" });
        const status = Object.fromEntries((await daftarGiro(FINANCE, deps)).lembar.filter((x) => x.kunci.startsWith("700800")).map((x) => [x.kunci, x.status]));
        assert.deepEqual(status, { "700800": "disetor", "700800@BCA": "ditolak", "700800@BRI": "diterima" });
        assert.deepEqual((await pool.query("SELECT kunci, jenis FROM giro_event WHERE kunci LIKE '700800%' ORDER BY id")).rows, [{ kunci: "700800", jenis: "ditolak" }, { kunci: "700800~2", jenis: "disetor" }]);
    });
});
