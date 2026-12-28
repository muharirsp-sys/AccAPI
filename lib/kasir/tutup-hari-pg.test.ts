/* P0.4 tahap 4B: penutupan harian bertingkat di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi); skema sekali-pakai per uji (pola kasus-pg.test.ts).
 * Diuji dari tabel sampai jawaban: hari berjalan tanpa tindakan; urutan Sales, Kasir, Incaso, Finance, Accounting; satu bagian selesai selagi yang lain
 * bekerja; pengecualian diajukan petugas dan disetujui pejabat lain; permintaan buka Kasir; berubah sejak selesai; angka belum terbaca bukan nol; sidik basi,
 * klik ganda, izin, dan tabel append-only. Tanpa env dilewati (kecuali uji murni di bawah). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { bukaHari, catatSetoran, GalatKasir, jelaskan, muatHari, tutupHari, type DepsHari, type IsianSetoran } from "./hari.ts";
import { tindakKasus } from "./kasus-db.ts";
import { tenggatBagian, type AksiBagian, type Bagian } from "./tutup-hari.ts";
import { catatSalesSelesai, daftarTutupHari, muatTutupHari, tindakTutupHari, uraiTindakan, type Aktor } from "./tutup-hari-db.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const D = "2026-10-05", DB = "DB-UJI", JT = 100_000_000; // D = Senin; JT = Rp 1 juta dalam sen
const wita = (t: string) => new Date(`${t}+08:00`);
const galat = (kode: string) => (e: unknown) => e instanceof GalatKasir && e.kode === kode;
const aktor = (id: string, ...izin: string[]): Aktor => ({ id, izin: new Set(izin) });
const KASIR = aktor("u-kasir", "kasir.view", "kasir.catat", "kasir.tutup"), INCASO = aktor("u-incaso", "pelunasan.kirim"), FINANCE = aktor("u-finance", "finance.view", "finance.update"),
    ACC = aktor("u-acc", "kasir.tutup_accounting"), OM = aktor("u-om", "kasir.view", "kasir.buka"),
    ADMIN = aktor("u-admin", "kasir.view", "kasir.catat", "kasir.tutup", "kasir.buka", "kasir.tutup_accounting", "pelunasan.kirim", "finance.view", "finance.update");

async function denganSkema(fn: (pool: Pool) => Promise<void>) {
    const skema = `uji_4b_${randomUUID().slice(0, 8)}`;
    const admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    const url = new URL(PG_URL);
    url.searchParams.set("options", `-c search_path=${skema}`);
    const pool = new Pool({ connectionString: url.toString(), max: 6 });
    try {
        await pool.query(await readFile(new URL("../../docs/handover/DDL_K1A.sql", import.meta.url), "utf8"));
        const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sql: string; sudahAda: string }[] };
        const migrasi = (nama: string) => migrations.find((m) => m.nama === nama)!;
        for (const nama of ["kasir_pelunasan_baca (status baca K1b)", "kasir_setoran giro (K2a)", "kasir tiga sumber", "daftar giro"]) await pool.query(migrasi(nama).sql);
        await pool.query(`CREATE TABLE ao_control_daily (id text PRIMARY KEY, sales_code text NOT NULL, date text NOT NULL, tagih_status text, tagih_cara text,
                tagih_nominal numeric(18,2), tagih_nota jsonb, tagih_pembayaran jsonb, checkin_at timestamp, checkout_at timestamp);`);
        const m = migrasi("tutup hari bertingkat");
        assert.equal((await pool.query(m.sudahAda)).rowCount, 0, "belum ada");
        await pool.query(m.sql);
        await pool.query(m.sql); // idempoten
        assert.equal((await pool.query(m.sudahAda)).rowCount, 1, "sudah ada");
        await pool.query(`
            CREATE TABLE accurate_employee (id bigint PRIMARY KEY, number text NOT NULL DEFAULT '', name text NOT NULL DEFAULT '', branch_id bigint,
                salesman boolean NOT NULL DEFAULT false, suspended boolean NOT NULL DEFAULT false, raw_data jsonb, synced_at timestamptz NOT NULL DEFAULT now());
            CREATE TABLE sales_code_merge (id text PRIMARY KEY, period_month integer NOT NULL, period_year integer NOT NULL, prefix text NOT NULL,
                from_sales_code text NOT NULL, to_sales_code text, decision text NOT NULL, decided_by text, created_at timestamp NOT NULL, updated_at timestamp NOT NULL);
            CREATE TABLE form_tagihan (id bigserial PRIMARY KEY, tanggal date NOT NULL, sales_code text NOT NULL);
            CREATE TABLE form_tagihan_nota (form_id bigint NOT NULL, faktur_id bigint NOT NULL, dibuang_pada timestamptz, kembali_pada timestamptz);
            CREATE TABLE sales_invoice (id bigint PRIMARY KEY, outstanding numeric(18,2) NOT NULL);
            CREATE TABLE kalender_kerja (id bigserial PRIMARY KEY, tanggal date NOT NULL, principle text NOT NULL DEFAULT '', kerja boolean NOT NULL, keterangan text NOT NULL);
            INSERT INTO accurate_employee (id, number, name, salesman) VALUES (1, 'KDA', 'SALES KDA', true), (2, 'KDJ', 'SALES KDJ', true), (3, 'KDR', 'SALES KDR', true);`);
        await fn(pool);
    } finally {
        await pool.end();
        await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
        await admin.end();
    }
}

const depsUji = (pool: Pool, jam: { t: Date }): DepsHari => ({ db: drizzle(pool), sekarang: () => jam.t, databaseId: async () => DB,
    nama: async (ids) => new Map(ids.map((i) => [i, `Nama ${i}`])), jeda: async () => undefined });
/** Satu kunjungan tertagih tunai; `keluar` = sudah check-out. */
async function kunjungi(pool: Pool, kode: string, fakturId: number, rupiah: number, keluar = true, tanggal = D) {
    await pool.query(`INSERT INTO ao_control_daily (id, sales_code, date, checkin_at, checkout_at, tagih_status, tagih_nominal, tagih_nota, tagih_pembayaran) VALUES ($1, $2, $3, now(), CASE WHEN $4 THEN now() END, 'tertagih', $5, $6, $7)`,
        [randomUUID(), kode, tanggal, keluar, rupiah, JSON.stringify([{ fakturId, nomor: `INV/${fakturId}`, nominal: rupiah }]), JSON.stringify([{ cara: "tunai", nominal: rupiah }])]);
}
async function cair(pool: Pool, id: number, rupiah: number, faktur: [number, number, number][], metode = "CASH_OTHER", tanggal = D) {
    await pool.query("INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, metode, cheque_amount, last_update) VALUES ($1, $2, $3, $4, $5, $6, 'x')", [DB, id, `SR/${id}`, tanggal, metode, rupiah]);
    for (const [fid, sid, ip] of faktur) await pool.query(`INSERT INTO kasir_pelunasan_faktur (database_id, pelunasan_id, faktur_id, nomor_faktur, master_salesman_id, invoice_payment) VALUES ($1, $2, $3, $4, $5, $6)`, [DB, id, fid, `INV/${fid}`, sid, ip]);
}
const lengkap = (pool: Pool, pada: Date, tanggal = D) => pool.query(`INSERT INTO kasir_pelunasan_baca (database_id, tanggal, status, jumlah_daftar, sisa_detail, selesai_pada, lengkap_pada, pemicu, akun_sinkron)
    VALUES ($1, $2, 'lengkap', 1, 0, now(), $3, 'cron', 'u-sinkron') ON CONFLICT (database_id, tanggal) DO UPDATE SET lengkap_pada = EXCLUDED.lengkap_pada, status = 'lengkap'`, [DB, tanggal, pada]);
const isian = (o: Partial<IsianSetoran> & { orang: string }) => ({ tanggal: D, kiriman: randomUUID(), tunai: 0, transfer: 0, giro: 0, noFormKasir: "FK-1",
    giroNomor: null, giroJatuhTempo: null, bank: null, ganti: null, buktiLama: false, catatan: null, dasar: [], buktiBaru: null, ...o });
const tutup = async (pool: Pool, jam: { t: Date }) => {
    await lengkap(pool, new Date(jam.t.getTime() - 60_000));
    return tutupHari({ tanggal: D, sidik: (await muatHari(D, { orang: null }, depsUji(pool, jam))).sidik! }, KASIR.id, depsUji(pool, jam));
};
const PENGECUALIAN = { risiko: "Uang tertahan di toko", bukti: "Foto nota toko", penanggungJawab: "SPV A", tindakLanjut: "Ditagih ulang besok pagi", target: "2026-10-07" };
const ALASAN = "Toko tutup lebih awal hari ini";

function alat(pool: Pool, jam: { t: Date }) {
    const deps = depsUji(pool, jam);
    const lihat = async (a: Aktor = OM) => { const r = await muatTutupHari(D, a, deps); return { ...r, per: Object.fromEntries(r.bagian.map((b) => [b.bagian, b])) as Record<Bagian, (typeof r.bagian)[number]> }; };
    const status = async () => Object.values((await lihat()).per).map((b) => b.status);
    const syarat = async (b: Bagian) => Object.fromEntries((await lihat()).per[b].syarat.map((s) => [s.kunci, s.jumlah]));
    const tindak = async (bagian: Bagian, aksi: AksiBagian, a: Aktor, lebih: Record<string, unknown> = {}) => tindakTutupHari(uraiTindakan({ tanggal: D, bagian, aksi, sidik: (await lihat(a)).per[bagian].sidik,
        alasan: aksi === "selesai" || aksi === "setuju" ? "" : ALASAN, pernyataan: true, pengecualian: PENGECUALIAN, ...lebih }, jam.t), a, deps);
    return { deps, lihat, status, syarat, tindak };
}

test("tenggat: Sales dan Kasir 20.00 hari itu; Incaso dan Finance hari kerja berikutnya; Accounting satu hari kerja sesudahnya", () => {
    const t = (b: Bagian, tanggal: string) => tenggatBagian(b, tanggal).toISOString();
    assert.deepEqual([t("sales", D), t("kasir", D)], ["2026-10-05T12:00:00.000Z", "2026-10-05T12:00:00.000Z"]);
    assert.deepEqual([t("incaso", D), t("finance", D), t("accounting", D)], ["2026-10-06T12:00:00.000Z", "2026-10-06T12:00:00.000Z", "2026-10-07T12:00:00.000Z"]);
    assert.deepEqual([t("incaso", "2026-10-10"), t("accounting", "2026-10-10")], ["2026-10-12T12:00:00.000Z", "2026-10-13T12:00:00.000Z"], "Sabtu: hari Minggu dilewati");
    assert.equal(tenggatBagian("incaso", D, [{ tanggal: "2026-10-06", principle: "", kerja: false, keterangan: "Libur perusahaan" }]).toISOString(), "2026-10-07T12:00:00.000Z", "libur perusahaan dilewati");
});

test("isian tindakan: alasan, pernyataan, dan kelima isian pengecualian wajib; target tidak boleh lampau", () => {
    const kini = wita("2026-10-06T09:00:00"), salah = galat("INPUT_SALAH"), dasar = { tanggal: D, bagian: "incaso", sidik: "x" };
    assert.equal(uraiTindakan({ ...dasar, aksi: "ajukan", alasan: `  ${ALASAN} `, pengecualian: PENGECUALIAN }, kini).alasan, ALASAN);
    for (const x of [{ aksi: "selesai" }, { aksi: "selesai", pernyataan: "ya" }, { aksi: "buka", alasan: "pendek" }, { aksi: "hapus" }, { aksi: "selesai", pernyataan: true, bagian: "gudang" },
        { aksi: "selesai", pernyataan: true, tanggal: "2026-10-07" }, { aksi: "ajukan", alasan: ALASAN }, ...Object.keys(PENGECUALIAN).map((k) => ({ aksi: "ajukan", alasan: ALASAN, pengecualian: { ...PENGECUALIAN, [k]: "" } })),
        { aksi: "ajukan", alasan: ALASAN, pengecualian: { ...PENGECUALIAN, target: "2026-10-05" } }, { aksi: "ajukan", alasan: ALASAN, pengecualian: { ...PENGECUALIAN, target: "2027-10-05" } }]) {
        assert.throws(() => uraiTindakan({ ...dasar, ...x }, kini), salah, JSON.stringify(x));
    }
    assert.equal(uraiTindakan({ ...dasar, bagian: "kasir", aksi: "ajukan", alasan: ALASAN }, kini).pengecualian, null, "permintaan buka Kasir cukup alasan");
});

test("PG 4B alur bersih: hari berjalan tanpa tindakan, lalu Kasir, Incaso, Finance, Accounting selesai berurutan; satu bagian tidak menahan bagian lain", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const jam = { t: wita("2026-10-05T10:00:00") }, { deps, lihat, status, syarat, tindak } = alat(pool, jam);
        assert.deepEqual(await status(), ["belum_mulai", "belum_mulai", "belum_mulai", "belum_mulai", "belum_mulai"]);
        await kunjungi(pool, "KDJ", 1, 1_000_000, false);
        await pool.query("INSERT INTO form_tagihan (id, tanggal, sales_code) VALUES (1, $1, 'KDJ'); ", [D]);
        await pool.query("INSERT INTO sales_invoice VALUES (1, 1000000), (2, 500000), (3, 0); INSERT INTO form_tagihan_nota (form_id, faktur_id) VALUES (1, 1), (1, 2), (1, 3)");
        assert.deepEqual(await syarat("sales"), { kunjungan_ada: 0, kunjungan_selesai: 1, uang_disetor: null, nota_kembali: 2 }, "pelunasan belum terbaca = belum pasti; nota lunas tidak ditagih");
        assert.deepEqual((await lihat(ADMIN)).bagian.flatMap((b) => b.aksi), [], "hari masih berjalan");
        await assert.rejects(tindak("incaso", "selesai", INCASO), galat("HARI_BERJALAN"));

        await catatSetoran(isian({ orang: "KDJ", tunai: JT }), KASIR.id, deps);
        await tutup(pool, jam);
        assert.deepEqual(await status(), ["sedang", "selesai", "sedang", "sedang", "belum_mulai"], "Kasir selesai walau Incaso dan Finance belum");
        assert.deepEqual(await syarat("incaso"), { kasir_tutup: 0, pelunasan_baca: 0, menunggu_posting: 1, selisih_baru: 0, kasus_incaso: 0 });
        await assert.rejects(tindak("incaso", "selesai", INCASO), galat("BELUM_TUNTAS"));
        await assert.rejects(tindak("finance", "selesai", INCASO), galat("BUKAN_PENANGGUNG_JAWAB"));
        const taut = async (a: Aktor) => (await lihat(a)).bagian.flatMap((b) => b.syarat.flatMap((s) => s.tautan ?? []));
        assert.deepEqual([[...new Set(await taut(ACC))], new Set(await taut(INCASO)), (await lihat(INCASO)).bukaKasir, (await lihat(KASIR)).bukaKasir], [[], new Set([`/tagihan-kunjungan?tanggal=${D}`, "/kasus-kasir"]), false, true], "tautan hanya ke layar yang boleh dibuka akun itu");
        await tindak("finance", "selesai", FINANCE);
        // Check-out dan nota kembali; nota 2 dibawa lagi besok oleh Sales yang sama = belum diserahkan, sampai dicatat kembali di form besok.
        await pool.query("UPDATE ao_control_daily SET checkout_at = now(); UPDATE form_tagihan_nota SET kembali_pada = now() WHERE faktur_id = 1; INSERT INTO form_tagihan (id, tanggal, sales_code) VALUES (2, '2026-10-06', 'KDJ'); INSERT INTO form_tagihan_nota (form_id, faktur_id) VALUES (2, 2)");
        await cair(pool, 1, 1_000_000, [[1, 2, 1_000_000]]);
        assert.deepEqual([(await syarat("sales")).nota_kembali, await catatSalesSelesai(deps)], [1, []]);
        await pool.query("UPDATE form_tagihan_nota SET kembali_pada = now() WHERE form_id = 2");
        assert.deepEqual(await status(), ["selesai", "selesai", "sedang", "selesai", "belum_mulai"]);
        assert.deepEqual(await catatSalesSelesai(deps), [], "sebelum 20.00 penagihan masih bisa bertambah");
        jam.t = wita("2026-10-05T20:00:00");
        assert.deepEqual([await catatSalesSelesai(deps), await catatSalesSelesai(deps)], [[D], []], "dicatat sekali oleh sistem");
        assert.equal((await lihat()).per.kasir.perubahan.length, 0, "pelunasan yang menyusul bukan perubahan Kasir");

        // Klik ganda = satu kejadian; sidik lama ditolak.
        const x = uraiTindakan({ tanggal: D, bagian: "incaso", aksi: "selesai", sidik: (await lihat(INCASO)).per.incaso.sidik, pernyataan: true }, jam.t);
        const dua = await Promise.allSettled([tindakTutupHari(x, INCASO, deps), tindakTutupHari(x, INCASO, deps)]);
        assert.deepEqual(dua.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
        assert.equal((await pool.query("SELECT 1 FROM tutup_hari_event WHERE bagian = 'incaso'")).rowCount, 1);
        const d = await daftarTutupHari(ACC, deps);
        assert.deepEqual([d.jumlah, d.hari.map((h) => h.tanggal).slice(0, 3), d.hari.length], [1, [D, "2026-10-03", "2026-10-02"], 8], "Minggu dilewati");
        await assert.rejects(tindak("accounting", "selesai", { id: "x", izin: new Set(["kasir.view"]) }), galat("BUKAN_PENANGGUNG_JAWAB"));
        await tindak("accounting", "selesai", ACC);
        assert.deepEqual(await status(), ["selesai", "selesai", "selesai", "selesai", "selesai"]);
        assert.equal((await daftarTutupHari(ACC, deps)).jumlah, 0);
        const r = (await lihat()).riwayat;
        assert.deepEqual(r.map((e) => `${e.bagian} ${e.jenis}`).sort(), ["accounting selesai", "finance selesai", "incaso selesai", "kasir tutup", "sales selesai"]);
        assert.equal(r.find((e) => e.bagian === "sales")!.oleh, "Sistem");
        assert.equal(r.find((e) => e.bagian === "finance")!.oleh, "Nama u-finance");

        // Pelunasan bertambah di Accurate sesudah semua selesai: Incaso dan Accounting berubah, Kasir dan Finance tidak.
        await cair(pool, 2, 250_000, [[9, 3, 250_000]]);
        const l = await lihat(ADMIN);
        assert.deepEqual(l.bagian.map((b) => b.perubahan.map((p) => p.label)), [[], [], ["Tidak ada selisih tanpa penjelasan dan tanpa kasus", "Pelunasan Incaso"], [], ["Incaso selesai", "Pelunasan Incaso"]]);
        assert.deepEqual(l.per.incaso.perubahan.at(-1), { label: "Pelunasan Incaso", sebelum: "1000000.00", sesudah: "1250000.00", uang: true });
        assert.deepEqual([l.per.incaso.aksi, l.per.accounting.aksi], [["ajukan", "buka"], ["ajukan", "buka"]]);
        // Pembacaan Accurate berikutnya gagal: tidak dibandingkan dan tidak dianggap selesai penuh.
        await pool.query("UPDATE kasir_pelunasan_baca SET status = 'sebagian'");
        assert.deepEqual([(await syarat("incaso")).pelunasan_baca, (await syarat("accounting")).bagian_incaso, (await lihat()).per.incaso.perubahan.length], [null, null, 0]);
        // Laporan transfer yang menyusul: Sales dan Finance berubah dengan nilai sebelum dan sesudah.
        await lengkap(pool, jam.t);
        await pool.query(`INSERT INTO ao_control_daily (id, sales_code, date, checkin_at, tagih_status, tagih_nominal, tagih_nota, tagih_pembayaran) VALUES ('susulan', 'KDJ', $1, now(), 'tertagih', 100000, '[{"fakturId":2,"nomor":"INV/2","nominal":100000}]', '[{"cara":"transfer","nominal":100000,"bank":"BANK A"}]')`, [D]);
        const s = await lihat(ADMIN);
        assert.deepEqual([s.per.sales.status, s.per.sales.perubahan.map((p) => [p.label, p.sebelum, p.sesudah])], ["selesai", [["Hasil kunjungan dilaporkan", "0", "1"], ["Uang yang dilaporkan sudah disetor", "0", "1"], ["Laporan Sales", "1000000.00", "1100000.00"]]]);
        assert.deepEqual(s.per.finance.perubahan, [{ label: "Transfer Sales BANK A", sebelum: "0.00", sesudah: "100000.00", uang: true }]);
        // Transfer yang hanya ada di Incaso = uang baru bagi Finance; posting setoran Kasir (tunai Rp 1 juta di atas) bukan.
        await cair(pool, 3, 750_000, [[8, 3, 750_000]], "BANK_TRANSFER");
        assert.deepEqual((await lihat()).per.finance.perubahan.filter((p) => p.label.includes("Incaso")).map((p) => [p.sebelum, p.sesudah]), [["0.00", "750000.00"]]);
        assert.ok(s.per.sales.aksi.includes("ajukan") && (await daftarTutupHari(KASIR, deps)).hari[0].tugas.includes("sales"));
    });
});

test("PG 4B pengecualian: diajukan petugas, disetujui pejabat lain, memburuk = ajukan ulang atau berubah sejak selesai, dibatalkan beralasan; kasus tetap terbuka", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const jam = { t: wita("2026-10-05T15:00:00") }, { deps, lihat, status, syarat, tindak } = alat(pool, jam);
        await kunjungi(pool, "KDJ", 1, 2_000_000);
        await kunjungi(pool, "KDR", 2, 1_000_000, false);
        await catatSetoran(isian({ orang: "KDJ", tunai: JT }), KASIR.id, deps);
        await catatSetoran(isian({ orang: "KDR", tunai: JT }), KASIR.id, deps);
        await cair(pool, 1, 1_000_000, [[1, 2, 1_000_000]]);
        await cair(pool, 2, 1_000_000, [[2, 3, 1_000_000]]);
        await lengkap(pool, jam.t);
        await jelaskan({ tanggal: D, jenis: "selisih", orang: "KDJ", pelunasan: JT, setoran: JT, laporan: 2 * JT, penjelasan: "Uang 1 juta masih di toko", tindakLanjut: "setor_susulan" }, KASIR.id, deps);
        await tutup(pool, jam);
        assert.deepEqual(await status(), ["sedang", "pengecualian", "sedang", "sedang", "belum_mulai"], "Kasir menutup dengan selisih yang dijelaskan");
        assert.deepEqual(await syarat("incaso"), { kasir_tutup: 0, pelunasan_baca: 0, menunggu_posting: 0, selisih_baru: 0, kasus_incaso: 1 });
        assert.deepEqual((await lihat()).per.sales.syarat.map((s) => s.jumlah), [0, 1, 0, 0], "selisih yang sudah dijelaskan bukan tanggungan Sales lagi");

        // Pengaju yang juga pejabat tidak bisa menyetujui sendiri; pejabat lain bisa.
        await tindak("incaso", "ajukan", ADMIN);
        assert.deepEqual([(await lihat(ADMIN)).per.incaso.aksi, (await lihat(OM)).per.incaso.aksi, (await lihat(INCASO)).per.incaso.aksi], [["tolak"], ["setuju", "tolak"], []]);
        await assert.rejects(tindak("incaso", "setuju", ADMIN), galat("PENGAJU_SENDIRI"));
        await assert.rejects(tindak("incaso", "setuju", INCASO), galat("BUKAN_PENANGGUNG_JAWAB"));
        assert.deepEqual((await daftarTutupHari(OM, deps)).hari[0].tugas, ["incaso"]);
        await tindak("incaso", "tolak", OM);
        assert.equal((await status())[2], "sedang");
        await tindak("incaso", "ajukan", INCASO);
        const { pengajuan } = (await lihat()).per.incaso;
        assert.deepEqual([pengajuan?.oleh, pengajuan?.alasan, pengajuan?.pengecualian?.target], ["Nama u-incaso", ALASAN, "2026-10-07"]);
        await tindak("incaso", "setuju", OM);
        assert.deepEqual([(await status())[2], (await lihat()).per.incaso.berlaku?.penanggungJawab], ["pengecualian", "SPV A"]);
        assert.equal((await syarat("incaso")).kasus_incaso, 1, "kasusnya tetap terbuka");

        // Sales: check-out yang tertinggal; memburuk sebelum disetujui = wajib diajukan ulang.
        await tindak("sales", "ajukan", KASIR);
        await kunjungi(pool, "KDR", 3, 0, false);
        await assert.rejects(tindak("sales", "setuju", OM), galat("MEMBURUK"));
        await tindak("sales", "tolak", OM);
        await tindak("sales", "ajukan", KASIR);
        await tindak("sales", "setuju", OM);
        await assert.rejects(tindak("sales", "selesai", KASIR), galat("BELUM_TUNTAS"));
        await tindak("finance", "selesai", FINANCE);
        await tindak("accounting", "selesai", ACC);
        assert.deepEqual(await status(), ["pengecualian", "pengecualian", "pengecualian", "selesai", "selesai"]);
        await kunjungi(pool, "KDR", 4, 0, false);
        const l = await lihat(KASIR);
        assert.deepEqual([l.per.sales.perubahan, l.per.sales.terlambat, l.per.sales.aksi], [[{ label: "Hasil kunjungan dilaporkan", sebelum: "2", sesudah: "3", uang: false }], false, ["ajukan", "buka"]]);
        assert.deepEqual(l.per.accounting.perubahan.map((p) => p.label), ["Sales selesai"]);
        jam.t = wita("2026-10-05T20:00:01");
        assert.equal((await lihat()).per.sales.terlambat, true);
        await pool.query("UPDATE ao_control_daily SET checkout_at = now()");
        assert.deepEqual([(await status())[0], (await lihat(KASIR)).per.sales.aksi], ["selesai", []], "begitu tuntas, selesai sendiri");

        // Kasus Incaso diselesaikan: petugas bisa menyatakan selesai penuh, lalu membatalkannya dengan alasan.
        const id = (await pool.query("SELECT id::int AS id FROM kasir_kasus WHERE pic = 'incaso'")).rows[0].id as number;
        await tindakKasus({ id, aksi: "selesai", alasan: "Uang sudah diterima di kantor" }, INCASO.id, INCASO.izin, deps);
        assert.deepEqual((await lihat(INCASO)).per.incaso.aksi, ["selesai", "buka"]);
        await tindak("incaso", "selesai", INCASO);
        assert.equal((await status())[2], "selesai");
        await tindak("incaso", "buka", INCASO);
        assert.deepEqual([(await status())[2], (await lihat()).per.accounting.perubahan.map((p) => p.label)], ["dibuka", ["Incaso selesai"]]);
    });
});

test("PG 4B Kasir: lewat 20.00 = terkunci dan belum selesai; permintaan buka disetujui OM; setoran susulan sesudah tutup ulang; uang tak teralokasi menahan Finance", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const jam = { t: wita("2026-10-05T14:00:00") }, { deps, lihat, status, syarat, tindak } = alat(pool, jam);
        await kunjungi(pool, "KDJ", 1, 1_000_000);
        await catatSetoran(isian({ orang: "KDJ", tunai: JT }), KASIR.id, deps);
        assert.deepEqual((await status())[1], "sedang");
        jam.t = wita("2026-10-05T20:00:00");
        assert.deepEqual(await status(), ["selesai", "terkunci", "belum_mulai", "belum_mulai", "belum_mulai"]);
        assert.deepEqual((await lihat(KASIR)).per.kasir.aksi, ["ajukan"]);
        await assert.rejects(tindak("kasir", "ajukan", INCASO), galat("BUKAN_PENANGGUNG_JAWAB"));
        await tindak("kasir", "ajukan", KASIR);
        // Ditarik dan disetujui bersamaan: hanya satu yang jadi, dan harinya terbuka hanya bila persetujuannya yang jadi.
        const balapan = await Promise.allSettled([tindak("kasir", "tolak", KASIR), tindak("kasir", "setuju", OM)]);
        assert.deepEqual(balapan.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
        assert.equal((await pool.query("SELECT 1 FROM kasir_hari_event WHERE jenis = 'buka'")).rowCount, balapan[1].status === "fulfilled" ? 1 : 0);
        if (balapan[1].status === "fulfilled") { jam.t = wita("2026-10-06T20:00:00"); }
        await tindak("kasir", "ajukan", KASIR);
        assert.deepEqual([(await status())[1], (await daftarTutupHari(OM, deps)).hari[0].tugas, (await daftarTutupHari(KASIR, deps)).jumlah], ["menunggu", ["kasir"], 0]);
        const r = await tindak("kasir", "setuju", OM);
        assert.ok("dibuka" in r && r.kunciBerikutnya === "2026-10-06T12:00:00.000Z");
        assert.equal((await status())[1], "dibuka");
        assert.deepEqual((await pool.query("SELECT jenis, alasan, oleh FROM kasir_hari_event ORDER BY id DESC LIMIT 1")).rows, [{ jenis: "buka", alasan: ALASAN, oleh: OM.id }]);
        jam.t = wita("2026-10-06T09:00:00");
        await cair(pool, 5, 300_000, [], "CREDIT_CARD");
        await jelaskanEmber(pool, deps);
        await tutup(pool, jam);
        assert.deepEqual([(await status()).slice(1, 4), (await syarat("finance")).tak_teralokasi, (await syarat("finance")).kasus_finance], [["pengecualian", "sedang", "sedang"], 0, 1]);
        // Uang baru tanpa pemilik sesudah Tutup: belum punya penjelasan dan belum punya kasus.
        await cair(pool, 6, 400_000, [], "CREDIT_CARD");
        assert.equal((await syarat("finance")).tak_teralokasi, 1);
        await assert.rejects(tindak("finance", "selesai", FINANCE), galat("BELUM_TUNTAS"));
        // Permintaan ditolak = kembali ke keadaan sebelumnya; hari yang sudah dibuka tidak punya permintaan menggantung. Bagian lain tidak ikut berubah.
        const sebelum = await status();
        await tindak("kasir", "ajukan", KASIR);
        assert.deepEqual(await status(), sebelum.map((x, i) => (i === 1 ? "menunggu" : x)));
        await tindak("kasir", "tolak", OM);
        assert.equal((await status())[1], "pengecualian");
        await tindak("kasir", "ajukan", KASIR);
        await bukaHari({ tanggal: D, alasan: "Dibuka langsung dari layar Kasir" }, OM.id, deps);
        assert.equal((await status())[1], "dibuka");
        await catatSetoran(isian({ orang: "KDR", tunai: JT / 2 }), KASIR.id, deps);
        await cair(pool, 7, 500_000, [[7, 3, 500_000]]);
        await jelaskan({ tanggal: D, jenis: "tak_teralokasi", pelunasanId: 6, sisa: 40_000_000, penjelasan: "Kartu kredit pelanggan B" }, KASIR.id, deps);
        jam.t = wita("2026-10-06T10:00:00");
        await tutup(pool, jam);
        assert.deepEqual((await lihat()).riwayat.filter((e) => e.jenis === "tutup").map((e) => e.angka?.setoran), ["1500000.00", "1000000.00"], "angka tiap penutupan tersimpan: sesudah dan sebelum dibuka");
    });
    async function jelaskanEmber(pool: Pool, deps: DepsHari) {
        await lengkap(pool, deps.sekarang());
        await jelaskan({ tanggal: D, jenis: "tak_teralokasi", pelunasanId: 5, sisa: 30_000_000, penjelasan: "Kartu kredit pelanggan A" }, KASIR.id, deps);
    }
});

test("PG 4B tertunda: belum terbaca tidak bisa dikecualikan; nilai yang membesar = ajukan ulang; tanggal lama yang menunggu, lewat target, dan hari Minggu yang berkegiatan tetap di daftar", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const jam = { t: wita("2026-10-05T20:00:00") }, { deps, lihat, tindak } = alat(pool, jam);
        await kunjungi(pool, "KDJ", 1, 1_000_000);
        assert.deepEqual([(await lihat(KASIR)).per.sales.aksi, (await lihat(INCASO)).per.incaso.aksi], [[], []]);
        await assert.rejects(tindak("sales", "ajukan", KASIR), galat("BELUM_TERBACA"));
        await lengkap(pool, jam.t);
        await tindak("sales", "ajukan", KASIR);
        await pool.query("UPDATE kasir_pelunasan_baca SET status = 'sebagian'");
        assert.deepEqual([(await lihat(OM)).per.sales.aksi, (await lihat(OM)).per.sales.pengajuan?.sendiri], [["tolak"], false]);
        await assert.rejects(tindak("sales", "setuju", OM), galat("BELUM_TERBACA"));
        await lengkap(pool, jam.t);
        await kunjungi(pool, "KDJ", 2, 4_000_000);
        await assert.rejects(tindak("sales", "setuju", OM), galat("MEMBURUK"), "tetap satu Sales, tetapi uangnya membesar");
        await tindak("sales", "tolak", OM);
        await tindak("sales", "ajukan", KASIR);

        jam.t = wita("2026-10-20T09:00:00");
        await kunjungi(pool, "KDR", 3, 0, true, "2026-10-18");
        const om = await daftarTutupHari(OM, deps);
        assert.deepEqual([om.jumlah, om.hari.at(-1)!.tanggal, om.hari.at(-1)!.tugas, om.hari.length, om.hari.some((h) => h.tanggal === "2026-10-18")], [1, D, ["sales"], 10, true]);
        await tindak("sales", "setuju", OM);
        const k = await daftarTutupHari(KASIR, deps);
        assert.deepEqual([k.hari.at(-1)!.tanggal, k.hari.at(-1)!.tugas, (await lihat(KASIR)).per.sales.aksi], [D, ["sales"], ["ajukan", "buka"]], "target 7 Oktober sudah lewat");
        await tindak("sales", "ajukan", KASIR, { pengecualian: { ...PENGECUALIAN, target: "2026-10-25" } });
        await tindak("sales", "setuju", OM);
        assert.ok(!(await daftarTutupHari(KASIR, deps)).hari.some((h) => h.tanggal === D), "target baru: tidak tertunda lagi");
    });
});

test("PG 4B Finance: posting transfer Kasir ke bank mana pun, juga atas nama salesman lain, bukan uang baru; transfer di luar catatan Kasir = berubah", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const jam = { t: wita("2026-10-05T14:00:00") }, { deps, lihat, tindak } = alat(pool, jam);
        const nomor = (id: number, awalan: string) => pool.query("UPDATE kasir_pelunasan SET nomor = $2 WHERE pelunasan_id = $1", [id, `${awalan}.2026.10.${id}`]);
        for (const [i, bank, orang] of [[0, "Maybank", "KDJ"], [1, "BCA", "KDR"]] as const) {
            await pool.query(`INSERT INTO ao_control_daily (id, sales_code, date, checkin_at, checkout_at, tagih_status, tagih_nominal, tagih_nota, tagih_pembayaran) VALUES ($1, $5, $2, now(), now(), 'tertagih', 1000000, $3, $4)`,
                [bank, D, JSON.stringify([{ fakturId: i + 1, nomor: `INV/${i + 1}`, nominal: 1_000_000 }]), JSON.stringify([{ cara: "transfer", nominal: 1_000_000, bank }]), orang]);
            await catatSetoran({ ...isian({ orang, transfer: JT, bank }), buktiBaru: `00000000-0000-4000-8000-00000000000${i}.png` }, KASIR.id, deps);
        }
        await tutup(pool, jam);
        await tindak("finance", "selesai", FINANCE);
        await cair(pool, 1, 1_000_000, [[11, 3, 1_000_000]], "BANK_TRANSFER"); await nomor(1, "110105");
        await cair(pool, 2, 1_000_000, [[12, 2, 1_000_000]], "BANK_TRANSFER"); await nomor(2, "110101");
        assert.deepEqual((await lihat()).per.finance.perubahan, []);
        await cair(pool, 3, 250_000, [[9, 3, 250_000]], "BANK_TRANSFER"); await nomor(3, "110105");
        assert.deepEqual((await lihat()).per.finance.perubahan, [{ label: "Transfer Incaso di luar catatan Kasir Maybank", sebelum: "0.00", sesudah: "250000.00", uang: true }]);
    });
});

test("PG 4B pencatatan Sales: satu tanggal galat tidak menahan yang lain; 61 pengajuan yang sudah beres tidak mengusir pengajuan asli dan dirapikan", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const jam = { t: wita("2026-10-06T21:00:00") }, { deps } = alat(pool, jam), lama = Array.from({ length: 61 }, (_, i) => new Date(Date.UTC(2026, 6, 1 + i)).toISOString().slice(0, 10));
        const ajukan = (tanggal: string, bagian: Bagian) => pool.query("INSERT INTO tutup_hari_event (tanggal, bagian, jenis, alasan, isi, oleh) VALUES ($1, $2, 'ajukan', $3, '{}', 'u-incaso')", [tanggal, bagian, ALASAN]);
        await kunjungi(pool, "KDJ", 1, -5, true, "2026-10-06");
        await kunjungi(pool, "KDJ", 2, 0);
        await ajukan("2026-01-05", "incaso");
        for (const t of lama) { await kunjungi(pool, "KDR", 3, 0, true, t); await ajukan(t, "sales"); }
        // Tanggal yang galat dibuang dulu dari daftar OM (daftar memang gagal utuh bila satu harinya tidak sah).
        const asli = console.error, galatnya: unknown[][] = [];
        await pool.query("UPDATE ao_control_daily SET checkin_at = NULL, tagih_status = NULL WHERE date = '2026-10-06'");
        assert.equal((await daftarTutupHari(OM, deps)).hari.at(-1)!.tanggal, "2026-01-05");
        await pool.query("UPDATE ao_control_daily SET checkin_at = now(), tagih_status = 'tertagih' WHERE date = '2026-10-06'");
        console.error = (...x) => { galatnya.push(x); };
        try { assert.deepEqual((await catatSalesSelesai(deps)).sort(), [...lama, D]); } finally { console.error = asli; }
        assert.deepEqual(galatnya.map((x) => x[1]), ["2026-10-06"]);
        assert.equal((await pool.query("SELECT 1 FROM tutup_hari_event WHERE bagian = 'sales' AND jenis = 'selesai' AND oleh = 'sistem'")).rowCount, 62);
    });
});

test("PG 4B penjaga tabel: append-only, bagian dan jenis sah, alasan minimal 15, selesai hanya bila semua syarat nol", { skip: pgSkip }, async () => {
    await denganSkema(async (pool) => {
        const isi = (jumlah: unknown) => JSON.stringify({ versi: 1, angka: {}, syarat: [{ kunci: "a", jumlah }] });
        const masuk = (bagian: string, jenis: string, alasan: string | null, x: string | null, oleh = "u") => pool.query("INSERT INTO tutup_hari_event (tanggal, bagian, jenis, alasan, isi, oleh) VALUES ($1, $2, $3, $4, $5, $6)", [D, bagian, jenis, alasan, x, oleh]);
        await masuk("incaso", "selesai", null, isi(0));
        for (const [i, a] of [["incaso", "selesai", null, isi(1)], ["incaso", "selesai", null, isi(null)], ["incaso", "selesai", null, "{}"], ["incaso", "selesai", null, '{"syarat": []}'], ["incaso", "selesai", null, null], ["kasir", "setuju", null, isi(0)],
            ["gudang", "tolak", ALASAN, null], ["incaso", "tolak", "pendek", null], ["incaso", "tolak", ALASAN, isi(0)], ["incaso", "hapus", ALASAN, null]].entries()) {
            await assert.rejects(masuk(a[0]!, a[1]!, a[2], a[3]), /violates check constraint/, String(i));
        }
        await assert.rejects(masuk("incaso", "tolak", ALASAN, null, " "), /violates check constraint/);
        for (const q of ["UPDATE tutup_hari_event SET oleh = 'x'", "DELETE FROM tutup_hari_event", "TRUNCATE tutup_hari_event"]) await assert.rejects(pool.query(q), /append-only/);
        const berkas = await readFile(new URL("../../db/migrations/0066_tutup_hari.sql", import.meta.url), "utf8");
        const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sql: string }[] };
        const rapi = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").trim();
        assert.equal(rapi(migrations.find((m) => m.nama === "tutup hari bertingkat")!.sql), rapi(berkas), "berkas SQL = entri migrate-pg");
    });
});
