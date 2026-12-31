/* Tujuan: uji P0.4 tahap 3 (owner 22 Des 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi); skema sekali-pakai per uji (pola hari-pg.test.ts).
 * Diuji dari tabel sampai jawaban: laporan Sales (ao_control_daily) masuk tiga sumber dan memindahkan uang ke Sales penagih; dua setoran
 * sehari di dua bank tersimpan terpisah berikut buktinya; baris setoran sebelum 0053; kasus bernomor saat Tutup, lewat tenggat posting,
 * selesai otomatis, tindakan penanggung jawab, balapan nomor. Tanpa env dilewati.
 * Caller: npm run test:pg. Dependensi: ./hari, ./kasus-db, pg. Main Functions: - (kasus uji). Side Effects: membuat dan menghapus skema sementara. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { bukaHari, cariBukti, catatSetoran, GalatKasir, jelaskan, muatHari, perbaruiKasus, tutupHari, type DepsHari, type IsianSetoran } from "./hari.ts";
import { daftarKasus, tanggalKasusTerbuka, tindakKasus, uraiTindakan } from "./kasus-db.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const D = "2026-10-05"; // Senin
const DB = "DB-UJI";
const KASIR = "u-kasir";
const JT = 100_000_000; // Rp 1 juta dalam sen
const wita = (t: string) => new Date(`${t}+08:00`);
const galat = (kode: string) => (e: unknown) => e instanceof GalatKasir && e.kode === kode;

async function denganSkema(fn: (pool: Pool) => Promise<void>) {
    const skema = `uji_p04_${randomUUID().slice(0, 8)}`;
    const admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    const url = new URL(PG_URL);
    url.searchParams.set("options", `-c search_path=${skema}`);
    const pool = new Pool({ connectionString: url.toString(), max: 6 });
    try {
        await pool.query(await readFile(new URL("../../docs/handover/DDL_K1A.sql", import.meta.url), "utf8"));
        const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sql: string }[] };
        for (const nama of ["kasir_pelunasan_baca (status baca K1b)", "kasir_setoran giro (K2a)", "kasir tiga sumber", "daftar giro"]) {
            await pool.query(migrations.find((m) => m.nama === nama)!.sql);
        }
        await pool.query(`
            CREATE TABLE ao_control_daily (id text PRIMARY KEY, sales_code text NOT NULL, date text NOT NULL, tagih_status text, tagih_cara text,
                tagih_nominal numeric(18,2), tagih_nota jsonb, tagih_pembayaran jsonb);
            CREATE TABLE kalender_kerja (id bigserial PRIMARY KEY, tanggal date NOT NULL, principle text NOT NULL DEFAULT '', kerja boolean NOT NULL, keterangan text NOT NULL);
            CREATE TABLE accurate_employee (id bigint PRIMARY KEY, number text NOT NULL DEFAULT '', name text NOT NULL DEFAULT '', branch_id bigint,
                salesman boolean NOT NULL DEFAULT false, suspended boolean NOT NULL DEFAULT false, raw_data jsonb, synced_at timestamptz NOT NULL DEFAULT now());
            CREATE TABLE sales_code_merge (id text PRIMARY KEY, period_month integer NOT NULL, period_year integer NOT NULL, prefix text NOT NULL,
                from_sales_code text NOT NULL, to_sales_code text, decision text NOT NULL, decided_by text, created_at timestamp NOT NULL, updated_at timestamp NOT NULL);
            INSERT INTO accurate_employee (id, number, name, salesman) VALUES (1, 'KDA', 'SALES KDA', true), (2, 'KDJ', 'SALES KDJ', true), (3, 'KDR', 'SALES KDR', true);`);
        await fn(pool);
    } finally {
        await pool.end();
        await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
        await admin.end();
    }
}

const jamUji = (t = "2026-10-05T10:00:00") => ({ t: wita(t) });
const depsUji = (pool: Pool, jam: { t: Date }): DepsHari => ({ db: drizzle(pool), sekarang: () => jam.t, databaseId: async () => DB,
    nama: async (ids) => new Map(ids.map((i) => [i, `Nama ${i}`])), jeda: async () => undefined });
async function lapor(pool: Pool, kode: string, nota: [number, number][], bayar: { cara: string; nominal: number; bank?: string }[] | null, tanggal = D) {
    const total = nota.reduce((a, n) => a + n[1], 0);
    await pool.query(`INSERT INTO ao_control_daily (id, sales_code, date, tagih_status, tagih_cara, tagih_nominal, tagih_nota, tagih_pembayaran)
        VALUES ($1, $2, $3, 'tertagih', $4, $5, $6, $7)`, [randomUUID(), kode, tanggal, bayar ? null : "tunai", total,
        JSON.stringify(nota.map(([fakturId, nominal]) => ({ fakturId, nomor: `INV/${fakturId}`, nominal }))), bayar ? JSON.stringify(bayar) : null]);
}
async function cair(pool: Pool, id: number, rupiah: number, faktur: [number, number, number][], metode = "CASH_OTHER", tanggal = D) {
    await pool.query(`INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, metode, cheque_amount, last_update) VALUES ($1, $2, $3, $4, $5, $6, 'x')`,
        [DB, id, metode === "BANK_TRANSFER" ? `110105.2026.10.${id}` : `SR/${id}`, tanggal, metode, rupiah]);
    for (const [fid, sid, ip] of faktur) {
        await pool.query(`INSERT INTO kasir_pelunasan_faktur (database_id, pelunasan_id, faktur_id, nomor_faktur, master_salesman_id, invoice_payment)
            VALUES ($1, $2, $3, $4, $5, $6)`, [DB, id, fid, `INV/${fid}`, sid, ip]);
    }
}
const lengkap = (pool: Pool, pada: Date, tanggal = D) => pool.query(`INSERT INTO kasir_pelunasan_baca (database_id, tanggal, status, jumlah_daftar, sisa_detail,
    selesai_pada, lengkap_pada, pemicu, akun_sinkron) VALUES ($1, $2, 'lengkap', 1, 0, now(), $3, 'cron', 'u-sinkron')
    ON CONFLICT (database_id, tanggal) DO UPDATE SET lengkap_pada = EXCLUDED.lengkap_pada`, [DB, tanggal, pada]);
const isian = (o: Partial<IsianSetoran> & { orang: string; buktiBaru?: string | null }) => ({ tanggal: D, kiriman: randomUUID(), tunai: 0, transfer: 0, giro: 0, noFormKasir: "FK-1",
    giroNomor: null, giroJatuhTempo: null, bank: null, ganti: null, buktiLama: false, catatan: null, dasar: [], buktiBaru: null, ...o });
const kasusDb = async (pool: Pool) => (await pool.query(`SELECT k.id::int AS id, k.nomor, k.orang, k.jenis, k.nominal, k.pic, e.jenis AS selesai FROM kasir_kasus k
    LEFT JOIN kasir_kasus_event e ON e.kasus_id = k.id AND e.jenis <> 'catatan' ORDER BY k.id`)).rows;
const tutup = async (pool: Pool, jam: { t: Date }, tanggal = D) => {
    await lengkap(pool, new Date(jam.t.getTime() - 60_000), tanggal);
    const h = await muatHari(tanggal, { orang: null }, depsUji(pool, jam));
    return await tutupHari({ tanggal, sidik: h.sidik! }, KASIR, depsUji(pool, jam)) as { kasus: string[] };
};

test("PG P0.4 tiga sumber: SALES KDJ menagih nota milik SALES KDA = satu baris SALES KDJ; instrumen + bank + laporan lama tanpa instrumen; laporan tanpa setoran menghalangi", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const jam = jamUji();
        const deps = depsUji(pool, jam);
        await lapor(pool, "KDJ", [[101, 700_000], [102, 300_000]], [{ cara: "tunai", nominal: 600_000 }, { cara: "transfer", nominal: 400_000, bank: "Maybank" }]);
        await lapor(pool, "KDR", [[103, 50_000.5]], null); // sebelum instrumen: cara tunggal
        await pool.query("INSERT INTO ao_control_daily (id, sales_code, date, tagih_status, tagih_nominal) VALUES ('x', 'KDA', $1, 'tidak_tertagih', 0)", [D]);
        await cair(pool, 1, 600_000, [[101, 1, 600_000]]); // salesman faktur = SALES KDA
        await cair(pool, 2, 400_000, [[101, 1, 100_000], [102, 1, 300_000]], "BANK_TRANSFER");
        await lengkap(pool, jam.t);
        await catatSetoran(isian({ orang: "KDJ", tunai: 60_000_000, transfer: 40_000_000, bank: "Maybank", buktiBaru: "a.jpg" }), KASIR, deps);
        const h = await muatHari(D, { orang: "KDJ" }, deps);
        assert.deepEqual(h.orang.map((o) => [o.orang, o.status, o.pelunasan, o.laporan?.total]), [["KDJ", "klop", "1000000.00", "1000000.00"], ["KDR", "belum_setor", "0.00", "50000.50"]]);
        assert.deepEqual([h.orang[0].laporan?.bank, h.orang[0].setoranPerBank, h.orang[0].pelunasanPerBank], [{ Maybank: "400000.00" }, { Maybank: "400000.00" }, { Maybank: "400000.00" }]);
        assert.equal(h.rincian?.pelunasan.length, 2, "rincian faktur ikut penagih");
        assert.deepEqual([h.total.laporan, h.penghalangTutup?.bisaDitutup], ["1050000.50", false]);
        // Penjelasan memuat laporan: klien yang belum melihat laporan ditolak.
        const pj = { tanggal: D, jenis: "selisih" as const, orang: "KDR", pelunasan: 0, setoran: 0, penjelasan: "SALES KDR setor besok pagi ya", tindakLanjut: "setor_susulan" as const };
        await assert.rejects(jelaskan({ ...pj, laporan: null }, KASIR, deps), galat("ANGKA_BERUBAH"));
        await jelaskan({ ...pj, laporan: 5_000_050 }, KASIR, deps);
        assert.equal((await muatHari(D, { orang: null }, deps)).penghalangTutup?.bisaDitutup, true);
    });
});

test("PG P0.4 setoran per kejadian: 09.30 Tunai + Permata, 13.15 Maybank tersimpan terpisah dengan dua bukti; koreksi satu kejadian; baris sebelum 0053 terbaca", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const jam = jamUji("2026-10-05T09:30:00");
        const deps = depsUji(pool, jam);
        await catatSetoran(isian({ orang: "KDJ", tunai: 10_000_000, transfer: 20_000_000, bank: "Permata", buktiBaru: "pagi.jpg", noFormKasir: "FK-1" }), KASIR, deps);
        jam.t = wita("2026-10-05T13:15:00");
        const r2 = await catatSetoran(isian({ orang: "KDJ", transfer: 5_000_000, bank: "Maybank", buktiBaru: "siang.jpg", noFormKasir: "FK-2", dasar: [{ kode: "KDJ", revisi: 1 }] }), "u-kasir-2", deps);
        assert.ok(r2);
        const o = (await muatHari(D, { orang: null }, deps)).orang[0];
        assert.deepEqual(o.kejadian.map((k) => [k.pada, k.oleh, k.total, k.bank, k.noFormKasir]), [
            ["2026-10-05T01:30:00.000Z", "Nama u-kasir", "300000.00", "Permata", "FK-1"], ["2026-10-05T05:15:00.000Z", "Nama u-kasir-2", "50000.00", "Maybank", "FK-2"]]);
        assert.deepEqual([o.setoran, o.setoranPerBank], [{ tunai: "100000.00", transfer: "250000.00", giro: "0.00", total: "350000.00" }, { Permata: "200000.00", Maybank: "50000.00" }]);
        const bukti = await Promise.all(o.kejadian.map(async (k) => (await cariBukti(k.setoranId, k.id, deps))?.bukti));
        assert.deepEqual(bukti, ["pagi.jpg", "siang.jpg"]);
        assert.equal((await cariBukti(o.kejadian[0].setoranId, "entah", deps))?.bukti, null);
        // Koreksi kejadian pagi: waktu + petugas asal tetap, kejadian siang tidak tersentuh, revisi lama utuh.
        await catatSetoran(isian({ orang: "KDJ", tunai: 9_000_000, transfer: 20_000_000, bank: "Permata", buktiLama: true, ganti: o.kejadian[0].id,
            dasar: [{ kode: "KDJ", revisi: 2 }] }), "u-kasir-2", deps);
        const k3 = (await muatHari(D, { orang: null }, deps)).orang[0].kejadian;
        assert.deepEqual(k3.map((k) => [k.id, k.tunai, k.oleh]), [[o.kejadian[0].id, "90000.00", "Nama u-kasir"], [o.kejadian[1].id, "0.00", "Nama u-kasir-2"]]);
        assert.deepEqual((await pool.query("SELECT revisi, tunai, jsonb_array_length(rincian) AS n FROM kasir_setoran ORDER BY revisi")).rows,
            [{ revisi: 1, tunai: "100000.00", n: 1 }, { revisi: 2, tunai: "100000.00", n: 2 }, { revisi: 3, tunai: "90000.00", n: 2 }]);
        // Baris sebelum 0053 (rincian NULL) = satu kejadian; setoran berikutnya menambah di atasnya.
        await pool.query(`INSERT INTO kasir_setoran (tanggal, salesman_kode, revisi, tunai, transfer, giro, no_form_kasir, bukti_transfer, dicatat_oleh, dicatat_pada)
            VALUES ($1, 'KDR', 1, 1000, 500, 0, 'FK-L', 'lama.jpg', 'u-lama', '2026-10-05T01:00:00Z')`, [D]);
        const lama = (await muatHari(D, { orang: null }, deps)).orang.find((x) => x.orang === "KDR")!.kejadian[0];
        assert.deepEqual([lama.tunai, lama.transfer, (await cariBukti(lama.setoranId, lama.id, deps))?.bukti], ["1000.00", "500.00", "lama.jpg"]);
        await catatSetoran(isian({ orang: "KDR", tunai: 100_000, dasar: [{ kode: "KDR", revisi: 1 }] }), KASIR, deps);
        const rina = (await muatHari(D, { orang: null }, deps)).orang.find((x) => x.orang === "KDR")!;
        assert.deepEqual([rina.setoran?.total, rina.kejadian.length, (await cariBukti(rina.kejadian[0].setoranId, rina.kejadian[0].id, deps))?.bukti], ["2500.00", 2, "lama.jpg"]);
        // Rincian yang jumlahnya tidak sama dengan kolom (disunting di luar aplikasi) = 422 terbaca.
        await pool.query(`INSERT INTO kasir_setoran (tanggal, salesman_kode, revisi, tunai, transfer, giro, no_form_kasir, dicatat_oleh, rincian)
            VALUES ($1, 'KDA', 1, 1000, 0, 0, 'FK-L', 'impor', '[]')`, [D]);
        await assert.rejects(muatHari(D, { orang: null }, deps), galat("ANGKA_TIDAK_SAH"));
    });
});

test("PG P0.4 kasus: Tutup membuat kasus selisih + metode berbeda + tak teralokasi; lewat tenggat posting -> kasus; cocok -> selesai otomatis; buka + tutup ulang tidak menggandakan", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const jam = jamUji();
        const deps = depsUji(pool, jam);
        // KDJ 8/7/7 (selisih 1 jt); KDR 6/6/5 (menunggu posting 1 jt); KDA laporan 4+1, setoran & Accurate 3+2 (metode berbeda 1 jt).
        await lapor(pool, "KDJ", [[1, 8_000_000]], [{ cara: "tunai", nominal: 8_000_000 }]);
        await cair(pool, 1, 7_000_000, [[1, 2, 7_000_000]]);
        await catatSetoran(isian({ orang: "KDJ", tunai: 7 * JT }), KASIR, deps);
        await lapor(pool, "KDR", [[2, 6_000_000]], [{ cara: "tunai", nominal: 6_000_000 }]);
        await cair(pool, 2, 5_000_000, [[2, 3, 5_000_000]]);
        await catatSetoran(isian({ orang: "KDR", tunai: 6 * JT }), KASIR, deps);
        await lapor(pool, "KDA", [[3, 5_000_000]], [{ cara: "tunai", nominal: 4_000_000 }, { cara: "transfer", nominal: 1_000_000, bank: "Maybank" }]);
        await cair(pool, 3, 3_000_000, [[3, 1, 3_000_000]]);
        await cair(pool, 4, 2_000_000, [[3, 1, 2_000_000]], "BANK_TRANSFER");
        await catatSetoran(isian({ orang: "KDA", tunai: 3 * JT, transfer: 2 * JT, bank: "Maybank", buktiBaru: "x.jpg" }), KASIR, deps);
        await cair(pool, 9, 250_000, [], "CREDIT_CARD");
        await assert.rejects(tutup(pool, jam), galat("TERHALANG"));
        await jelaskan({ tanggal: D, jenis: "selisih", orang: "KDJ", pelunasan: 7 * JT, setoran: 7 * JT, laporan: 8 * JT, penjelasan: "Uang 1 juta masih di toko", tindakLanjut: "setor_susulan" }, KASIR, deps);
        await jelaskan({ tanggal: D, jenis: "tak_teralokasi", pelunasanId: 9, sisa: 25_000_000, penjelasan: "Kartu kredit pelanggan A" }, KASIR, deps);
        assert.equal(await perbaruiKasus(D, DB, deps).then((r) => r?.dibuat.length), 0, "sebelum Tutup dan sebelum tenggat: tanpa kasus");
        const t = await tutup(pool, jam);
        assert.deepEqual(t.kasus, ["KASUS-2026-00001", "KASUS-2026-00002", "KASUS-2026-00003"]);
        assert.deepEqual((await kasusDb(pool)).map((k) => [k.orang, k.jenis, k.nominal, k.pic, k.selesai]), [
            ["KDA", "metode_beda", "1000000.00", "finance", null], ["KDJ", "selisih_setoran", "-1000000.00", "incaso", null], ["", "tak_teralokasi", "250000.00", "finance", null]]);
        assert.equal((await pool.query("SELECT rincian->>'penjelasan' AS p FROM kasir_kasus WHERE orang = 'KDJ'")).rows[0].p, "Uang 1 juta masih di toko");
        // Tenggat posting = Selasa 20.00 WITA.
        jam.t = wita("2026-10-06T19:59:00");
        assert.deepEqual(await perbaruiKasus(D, DB, deps), { dibuat: [], selesai: 0 });
        jam.t = wita("2026-10-06T20:00:00");
        assert.deepEqual(await perbaruiKasus(D, DB, deps), { dibuat: ["KASUS-2026-00004"], selesai: 0 });
        assert.deepEqual(await perbaruiKasus(D, DB, deps), { dibuat: [], selesai: 0 }, "diulang = tanpa kasus kedua");
        assert.deepEqual((await kasusDb(pool)).at(-1), { id: 4, nomor: "KASUS-2026-00004", orang: "KDR", jenis: "posting_terlambat", nominal: "1000000.00", pic: "incaso", selesai: null });
        // Incaso memposting kekurangannya -> selesai otomatis; kasus lain tetap terbuka.
        await cair(pool, 5, 1_000_000, [[2, 3, 1_000_000]]);
        assert.deepEqual(await perbaruiKasus(D, DB, deps), { dibuat: [], selesai: 1 });
        assert.deepEqual((await kasusDb(pool)).map((k) => k.selesai), [null, null, null, "selesai_otomatis"]);
        // Buka lalu koreksi setoran KDJ menjadi 8 jt: selisih setoran beres; Tutup ulang tidak menggandakan kasus yang masih terbuka.
        await bukaHari({ tanggal: D, alasan: "Setoran susulan SALES KDJ" }, "u-om", deps);
        await catatSetoran(isian({ orang: "KDJ", tunai: JT, dasar: [{ kode: "KDJ", revisi: 1 }] }), KASIR, deps);
        assert.deepEqual((await tutup(pool, jam)).kasus, ["KASUS-2026-00005"], "8/8/7 lewat tenggat = posting terlambat");
        assert.deepEqual((await kasusDb(pool)).map((k) => [k.jenis, k.selesai]), [["metode_beda", null], ["selisih_setoran", "selesai_otomatis"], ["tak_teralokasi", null],
            ["posting_terlambat", "selesai_otomatis"], ["posting_terlambat", null]]);
        // KDJ mengubah laporannya sendiri (5 jt instrumen lain / dihapus) sesudah kasus dibuat: angka "cocok" tidak menutup kasusnya (tinjauan T1).
        await cair(pool, 6, 1_000_000, [[1, 2, 1_000_000]]);
        await pool.query("UPDATE ao_control_daily SET tagih_pembayaran = '[{\"cara\":\"tunai\",\"nominal\":7000000},{\"cara\":\"transfer\",\"nominal\":1000000,\"bank\":\"BRI\"}]' WHERE sales_code = 'KDJ'");
        assert.equal((await perbaruiKasus(D, DB, deps))!.selesai, 0, "laporan berubah = tidak selesai otomatis");
        await pool.query("UPDATE ao_control_daily SET tagih_pembayaran = '[{\"cara\":\"tunai\",\"nominal\":8000000}]' WHERE sales_code = 'KDJ'");
        assert.equal((await perbaruiKasus(D, DB, deps))!.selesai, 1, "laporan kembali seperti semula + pelunasan masuk = selesai");
        await pool.query("DELETE FROM kasir_pelunasan_faktur WHERE pelunasan_id = 6; DELETE FROM kasir_pelunasan WHERE pelunasan_id = 6;");
        assert.deepEqual([await tanggalKasusTerbuka(DB, "2026-10-06", 14, deps), await tanggalKasusTerbuka(DB, D, 14, deps)], [[D], []]);
        // Pelunasan dihapus di Accurate beberapa hari kemudian: hari tertutup menandai perubahan; kasus terbuka tidak hilang diam-diam.
        await pool.query("DELETE FROM kasir_pelunasan_faktur WHERE pelunasan_id = 1; DELETE FROM kasir_pelunasan WHERE pelunasan_id = 1;");
        jam.t = wita("2026-10-10T10:00:00");
        const h = await muatHari(D, { orang: null }, deps);
        assert.deepEqual([Boolean(h.hari.berubahSejakDitutup), h.orang.find((o) => o.orang === "KDJ")!.status], [true, "menunggu_posting"]);
        // Status baca bukan lengkap = tidak menilai apa pun.
        await pool.query("DELETE FROM kasir_pelunasan_baca");
        assert.equal(await perbaruiKasus(D, DB, deps), null);
    });
});

test("PG P0.4 tindakan kasus: hanya penanggung jawab; alasan ≥ 15; klik ganda 409; selesai manual tidak dibuat ulang selama nominal sama; nomor tanpa bentrok antarhari", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const jam = jamUji("2026-10-08T21:00:00");
        const deps = depsUji(pool, jam);
        const hari = ["2026-10-05", "2026-10-06", "2026-10-07"];
        for (const [i, tanggal] of hari.entries()) {
            await lapor(pool, "KDR", [[10 + i, 1_000_000]], [{ cara: "tunai", nominal: 1_000_000 }], tanggal);
            await pool.query(`INSERT INTO kasir_setoran (tanggal, salesman_kode, revisi, tunai, transfer, giro, no_form_kasir, dicatat_oleh) VALUES ($1, 'KDR', 1, 1000000, 0, 0, 'F', 'x')`, [tanggal]);
            await lengkap(pool, jam.t, tanggal);
        }
        // Tiga tanggal serentak -> tiga nomor berurutan, tanpa galat unik.
        const r = await Promise.all(hari.map((t) => perbaruiKasus(t, DB, deps)));
        assert.deepEqual(r.flatMap((x) => x!.dibuat).sort(), ["KASUS-2026-00001", "KASUS-2026-00002", "KASUS-2026-00003"]);
        const id = (await pool.query("SELECT id::int AS id FROM kasir_kasus WHERE tanggal = $1", [D])).rows[0].id as number;
        const incaso = new Set(["pelunasan.kirim"]);
        const selesai = uraiTindakan({ id, aksi: "selesai", alasan: "  Sudah diposting tanggal 9 Oktober  " });
        for (const alasan of ["pendek", "", undefined, "x".repeat(1001)]) assert.throws(() => uraiTindakan({ id, aksi: "selesai", alasan }), galat("INPUT_SALAH"));
        assert.throws(() => uraiTindakan({ id: "1", aksi: "selesai", alasan: "x".repeat(20) }), galat("INPUT_SALAH"));
        await assert.rejects(tindakKasus(selesai, "u-kasir", new Set(["kasir.view", "kasir.catat", "kasir.tutup"]), deps), galat("BUKAN_PENANGGUNG_JAWAB"));
        await assert.rejects(tindakKasus(selesai, "u-fin", new Set(["finance.view", "finance.update"]), deps), galat("BUKAN_PENANGGUNG_JAWAB"));
        await assert.rejects(tindakKasus({ ...selesai, id: 999 }, "u-inc", incaso, deps), galat("TIDAK_ADA"));
        await tindakKasus({ ...selesai, aksi: "catatan", alasan: "Menunggu bukti dari toko" }, "u-inc", incaso, deps);
        const dua = await Promise.allSettled([tindakKasus(selesai, "u-inc", incaso, deps), tindakKasus(selesai, "u-om", new Set(["kasir.buka"]), deps)]);
        assert.deepEqual(dua.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
        assert.ok(galat("KASUS_SELESAI")((dua.find((x) => x.status === "rejected") as PromiseRejectedResult).reason));
        const d = await daftarKasus(incaso, deps);
        // Ketiganya dibuat bersamaan, jadi urutan nomor antar yang terbuka bebas; yang selesai tetap paling bawah.
        const daftar = d.kasus.map((k) => [k.tanggal, k.selesai, k.nama, k.bolehTindak] as const);
        assert.deepEqual([...daftar.slice(0, 2).sort((x, y) => x[0].localeCompare(y[0])), ...daftar.slice(2)], [["2026-10-06", false, "SALES KDR", true], ["2026-10-07", false, "SALES KDR", true], ["2026-10-05", true, "SALES KDR", true]]
            .sort((a, b) => Number(a[1]) - Number(b[1])));
        assert.deepEqual(d.kasus.at(-1)!.riwayat.map((x) => x.jenis), ["catatan", "selesai"]);
        assert.deepEqual(await perbaruiKasus(D, DB, deps), { dibuat: [], selesai: 0 }, "selesai manual, nominal sama: tidak dibuat ulang");
        await cair(pool, 1, 400_000, [[10, 3, 400_000]]);
        assert.equal((await perbaruiKasus(D, DB, deps))!.dibuat.length, 1, "nominal berubah = kasus baru");
        await assert.rejects(pool.query("UPDATE kasir_kasus SET nominal = 1"), /append-only/);
        await assert.rejects(pool.query("DELETE FROM kasir_kasus_event"), /append-only/);
    });
});

test("PG P0.4 kasus Sales yang mencabut laporannya tidak selesai sendiri (tinjauan T1)", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const jam = jamUji();
        const deps = depsUji(pool, jam);
        await lapor(pool, "KDJ", [[1, 5_000_000]], [{ cara: "tunai", nominal: 5_000_000 }]);
        await lengkap(pool, jam.t);
        await jelaskan({ tanggal: D, jenis: "selisih", orang: "KDJ", pelunasan: 0, setoran: 0, laporan: 5 * JT, penjelasan: "Uang belum disetor SALES KDJ", tindakLanjut: "setor_susulan" }, KASIR, deps);
        assert.deepEqual((await tutup(pool, jam)).kasus, ["KASUS-2026-00001"]);
        await pool.query("UPDATE ao_control_daily SET tagih_status = 'tidak_tertagih', tagih_nominal = 0");
        assert.deepEqual(await perbaruiKasus(D, DB, deps), { dibuat: [], selesai: 0 });
        assert.equal((await kasusDb(pool))[0].selesai, null);
    });
});

test("PG P0.4 uang yang pindah lewat laporan Sales lain sesudah Tutup tidak menutup kasus (tinjauan ulang 1), seluruhnya atau sebagian", { skip: pgSkip }, async () => {
    for (const sebagian of [false, true]) await denganSkema(async (pool) => {
        const jam = jamUji();
        const deps = depsUji(pool, jam);
        await cair(pool, 1, 5_000_000, [[1, 1, 5_000_000]]); // nota SALES KDA, tanpa laporan
        if (sebagian) {
            await cair(pool, 2, 2_000_000, [[2, 1, 2_000_000]]);
            await catatSetoran(isian({ orang: "KDA", tunai: 2 * JT }), KASIR, deps);
        }
        await lengkap(pool, jam.t);
        await jelaskan({ tanggal: D, jenis: "selisih", orang: "KDA", pelunasan: (sebagian ? 7 : 5) * JT, setoran: sebagian ? 2 * JT : 0, laporan: null,
            penjelasan: "Uang belum disetor SALES KDA", tindakLanjut: "setor_susulan" }, KASIR, deps);
        assert.equal((await tutup(pool, jam)).kasus.length, 1);
        await lapor(pool, "KDJ", [[1, 5_000_000]], [{ cara: "tunai", nominal: 5_000_000 }]);
        const h = await muatHari(D, { orang: null }, deps);
        assert.deepEqual(h.orang.map((o) => [o.orang, o.status]), sebagian ? [["KDA", "klop"], ["KDJ", "belum_setor"]] : [["KDJ", "belum_setor"]]);
        assert.deepEqual(await perbaruiKasus(D, DB, deps), { dibuat: [], selesai: 0 });
    });
});

test("PG P0.4 nomor kiriman: kiriman ulang = sudahAda; nominal sama dari Kasir lain = 409 lalu tercatat sebagai setoran kedua (tinjauan layar TINGGI)", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const deps = depsUji(pool, jamUji());
        const satu = isian({ orang: "KDJ", tunai: 50_000_000, noFormKasir: "FK-1" });
        const dobel = await Promise.all([catatSetoran(satu, KASIR, deps), catatSetoran(satu, KASIR, deps)]) as { sudahAda?: true }[];
        assert.deepEqual(dobel.map((x) => Boolean(x.sudahAda)).sort(), [false, true]);
        const dua = isian({ orang: "KDJ", tunai: 50_000_000, noFormKasir: "FK-2" });
        await assert.rejects(catatSetoran(dua, "u-kasir-2", deps), galat("SETORAN_BERUBAH"));
        await catatSetoran({ ...dua, dasar: [{ kode: "KDJ", revisi: 1 }] }, "u-kasir-2", deps);
        let k = (await muatHari(D, { orang: null }, deps)).orang[0].kejadian;
        assert.deepEqual(k.map((x) => [x.id, x.noFormKasir, x.tunai]), [[satu.kiriman, "FK-1", "500000.00"], [dua.kiriman, "FK-2", "500000.00"]]);
        const koreksi = isian({ orang: "KDJ", tunai: 50_000_000, noFormKasir: "FK-1B", ganti: satu.kiriman, dasar: [{ kode: "KDJ", revisi: 2 }] });
        await catatSetoran(koreksi, KASIR, deps);
        assert.equal((await catatSetoran(koreksi, KASIR, deps) as { sudahAda?: true }).sudahAda, true);
        await assert.rejects(catatSetoran({ ...koreksi, tunai: 60_000_000 }, KASIR, deps), galat("KIRIMAN_BEDA"));
        k = (await muatHari(D, { orang: null }, deps)).orang[0].kejadian;
        assert.deepEqual(k.map((x) => [x.id, x.kiriman, x.noFormKasir]), [[satu.kiriman, koreksi.kiriman, "FK-1B"], [dua.kiriman, null, "FK-2"]]);
    });
});
