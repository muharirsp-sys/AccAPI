/* P0.4 Pembayaran (owner 21 Des 2026) di Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi): SKEMA SEKALI-PAKAI (tabel disalin
 * `LIKE public.*` + 0051 + 0052; search_path hanya skema itu; DROP di akhir). Lewat titik masuk ASLI: upsertAoControl menyimpan instrumen
 * (tagih_pembayaran) + sisaAwal; menungguPostingFaktur (tiga saldo lintas hari, kecuali kunjungan sendiri); penyusunan Form Tagihan tidak membawa
 * nota yang sudah diterima penuh; muatFormTagihan menampilkan angka menunggu; daftarTagihanKunjungan menandai referensi yang sama di kunjungan
 * lain (tidak ditolak). Data contoh generik. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { periksaTagihan, type Tagihan } from "./nota.ts";
import { pasangKunjungan } from "./uji-skema.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const pgSkip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["sales_profile", "jks_master", "ao_control_daily", "kunjungan_luar_rute", "noo_toko", "toko_koordinat", "customer", "branch",
    "accurate_employee", "sales_invoice", "form_tagihan", "form_tagihan_nota"];
const skema = `uji_p04_${randomUUID().slice(0, 8)}`;
const [H1, H2] = ["2026-12-29", "2027-01-05"]; // Selasa
const FOTO = (n: number) => `/api/uploads/form-kontrol/0b5f3c1e-9a7d-4c2b-8e1f-${String(n).padStart(12, "0")}.jpg`;
let admin: Pool;
let pool: Pool;
let fk: typeof import("./db.ts");
let nota: typeof import("./nota-db.ts");

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    for (const f of ["0051_cabang_faktur", "0052_tagih_pembayaran"]) await pool.query(await readFile(new URL(`../../db/migrations/${f}.sql`, import.meta.url), "utf8"));
    await pasangKunjungan(pool);
    await pool.query("CREATE TABLE giro_event (id bigserial PRIMARY KEY, kunci text NOT NULL, jenis text NOT NULL, lembar jsonb NOT NULL)"); // kolom yang dibaca (0054)
    await pool.query("CREATE TABLE kasir_pelunasan (database_id text, pelunasan_id bigint, metode text, cheque_no text)");
    await pool.query("CREATE TABLE kasir_pelunasan_faktur (database_id text, pelunasan_id bigint, faktur_id bigint, invoice_payment numeric(18,2))");
    await pool.query(`INSERT INTO branch (id, name, default_branch, suspended, raw_data, last_update) VALUES (1, 'CUSSONS', false, false, '{}', '')`);
    await pool.query(`INSERT INTO customer (id, "customerNo", name, raw_data, last_update, branch_id, branch_name, suspended) VALUES
        (11, 'C-A1-CS', 'TOKO A', '{}', '', 1, 'CUSSONS', false), (12, 'C-B1-CS', 'TOKO B', '{}', '', 1, 'CUSSONS', false)`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended, raw_data) VALUES (101, 'S-A', 'SALES A', 1, true, false, '{}')`);
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, principle, branch, accurate_linked, created_at, updated_at) VALUES
        ('p1', 'u1', 'S-A', 'SALES A', 'CUSSONS', 'CUSSONS', true, now(), now())`);
    await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, visit_frequency,
        is_active, created_at, updated_at) VALUES ('ja', 'S-A', 'SALES A', 'C-A1', 'TOKO A', 'Selasa', 'all', 'CUSSONS', 4, true, now(), now()),
        ('jb', 'S-A', 'SALES A', 'C-B1', 'TOKO B', 'Selasa', 'all', 'CUSSONS', 4, true, now(), now())`);
    const faktur = (id: number, cust: string, sisa: number) => `(${id}, 'INV/2612/P${id}', '01/12/2026', '${cust}', 'TOKO', ${sisa}, ${sisa}, 'Belum Lunas',
        '31/12/2026', '"{}"', '', 101)`;
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, total_amount, outstanding, status, due_date, raw_data,
        last_update, salesman_id) VALUES ${faktur(9501, "C-A1-CS", 5_000_000)}, ${faktur(9502, "C-A1-CS", 1_000_000)}, ${faktur(9601, "C-B1-CS", 700_000)}`);
    process.env.DATABASE_URL = u.toString();
    fk = await import("./db.ts");
    nota = await import("./nota-db.ts");
});

after(async () => {
    if (!PG_URL) return;
    await (await import("../db.ts")).pool.end().catch(() => undefined);
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});

/** Simpan kunjungan seperti route ao-control: periksaTagihan lalu sisaAwal dari bacaan server. */
async function simpan(date: string, custCode: string, isi: Record<string, unknown>, sisaAwal: Record<number, number>) {
    const r = periksaTagihan(isi);
    assert.ok("tagihan" in r && r.tagihan?.status === "tertagih");
    const t = r.tagihan as Extract<Tagihan, { status: "tertagih" }>;
    for (const x of t.nota) x.sisaAwal = sisaAwal[x.fakturId];
    const h = await fk.upsertAoControl({ salesCode: "S-A", custCode, principle: "CUSSONS", date, status: "not_order", noOrderReasonCode: "R01",
        createdBy: "uji", tagihan: t });
    assert.ok(!("galat" in h), JSON.stringify(h));
}

test("PG P0.4: instrumen tersimpan, tiga saldo lintas hari, nota diterima penuh tidak dibawa, referensi ganda ditandai", { skip: pgSkip }, async () => {
    // H1: toko A membayar 9501 Rp 2 jt (dari 5 jt) + 9502 penuh Rp 1 jt; tunai + transfer BCA FT1 + transfer Maybank (dua transfer).
    await simpan(H1, "C-A1", { status: "tertagih", fotoUrl: FOTO(1),
        nota: [{ fakturId: 9501, nomor: "INV/2612/P9501", nominal: 2_000_000 }, { fakturId: 9502, nomor: "INV/2612/P9502", nominal: 1_000_000 }],
        pembayaran: [{ cara: "tunai", nominal: 500_000 }, { cara: "transfer", nominal: 1_500_000, bank: "BCA", referensi: "FT1", fotoUrl: FOTO(2) },
            { cara: "transfer", nominal: 1_000_000, bank: "Maybank", fotoUrl: FOTO(3) }] }, { 9501: 5_000_000, 9502: 1_000_000 });
    const [simpanan] = (await pool.query(`SELECT tagih_pembayaran, tagih_nota FROM ao_control_daily WHERE date = $1`, [H1])).rows;
    assert.deepEqual(simpanan.tagih_pembayaran.map((b: { id: string; bank?: string }) => [b.id, b.bank ?? null]), [["k1", null], ["k2", "BCA"], ["k3", "Maybank"]]);
    assert.deepEqual(simpanan.tagih_nota.map((n: { sisaAwal: number }) => n.sisaAwal), [5_000_000, 1_000_000]);

    // H2 (belum diposting Incaso): menunggu 9501 = 2 jt, 9502 = 1 jt; kunjungan H1 sendiri tidak mengurangi dirinya.
    const sisa = new Map([[9501, 5_000_000], [9502, 1_000_000], [9601, 700_000]]);
    assert.deepEqual([...await nota.menungguPostingFaktur(sisa, H2)].sort(), [[9501, 2_000_000], [9502, 1_000_000]]);
    assert.deepEqual([...await nota.menungguPostingFaktur(sisa, H2, { salesCode: "S-A", custCode: "C-A1", principle: "CUSSONS", date: H1 })], []);

    // Form Tagihan H2: 9502 sudah diterima penuh -> tidak dibawa; 9501 dibawa dan Incaso melihat 2 jt menunggu posting.
    await nota.pastikanFormTagihan(H2);
    const form = await nota.muatFormTagihan(H2);
    const baris = form.flatMap((f) => f.nota.map((n) => [n.fakturId, n.menunggu]));
    assert.deepEqual(baris.sort(), [[9501, 2_000_000], [9601, 0]]);

    // Incaso memposting 2 jt + 1 jt di Accurate -> tidak ada lagi yang menunggu.
    await pool.query(`UPDATE sales_invoice SET outstanding = CASE id WHEN 9501 THEN 3000000 WHEN 9502 THEN 0 ELSE outstanding END`);
    assert.deepEqual([...await nota.menungguPostingFaktur(new Map([[9501, 3_000_000], [9502, 0]]), H2)], []);

    // H2: toko B membayar dengan referensi BCA FT1 yang SAMA -> tersimpan (tidak ditolak), Incaso melihat tanda periksa.
    await simpan(H2, "C-B1", { status: "tertagih", fotoUrl: FOTO(4), nota: [{ fakturId: 9601, nomor: "INV/2612/P9601", nominal: 700_000 }],
        pembayaran: [{ cara: "transfer", nominal: 700_000, bank: "bca", referensi: " ft1 " }] }, { 9601: 700_000 });
    const hari = await nota.daftarTagihanKunjungan(H2, H2);
    assert.equal(hari.length, 1);
    assert.equal(hari[0].buktiGanda.length, 1);
    assert.match(hari[0].buktiGanda[0], /^Referensi BCA FT1 juga dicatat di S-A · TOKO A · 2026-12-29$/);
    assert.deepEqual((await nota.daftarTagihanKunjungan(H1, H2))[0].buktiGanda, [`Referensi BCA FT1 juga dicatat di S-A · TOKO B · ${H2}`]);

    // Baris sebelum P0.4 (tanpa sisaAwal): dihitung penuh hanya pada HARI YANG SAMA (penjaga lama), tidak lintas hari.
    await pool.query(`UPDATE ao_control_daily SET tagih_nota = (SELECT jsonb_agg(x - 'sisaAwal') FROM jsonb_array_elements(tagih_nota) x)
        WHERE date = $1 AND cust_code = 'C-B1'`, [H2]);
    assert.deepEqual([...await nota.menungguPostingFaktur(new Map([[9601, 700_000]]), H2)], [[9601, 700_000]]);
    assert.deepEqual([...await nota.menungguPostingFaktur(new Map([[9601, 700_000]]), "2027-01-12")], []);
});

test("P0.4 4A giro ditolak bukan uang diterima: nota terbuka lagi sebelum dan sesudah pelunasannya dibatalkan; bagian tunai tetap dihitung; penolakan dibatalkan = dihitung lagi", { skip: pgSkip }, async () => {
    const H3 = "2027-02-09";
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, total_amount, outstanding, status, due_date, raw_data, last_update, salesman_id)
        VALUES (9701, 'INV/2612/P9701', '01/12/2026', 'C-B1-CS', 'TOKO B', 5000000, 5000000, 'Belum Lunas', '31/12/2026', '"{}"', '', 101)`);
    await simpan(H3, "C-B1", { status: "tertagih", fotoUrl: FOTO(9), nota: [{ fakturId: 9701, nomor: "INV/2612/P9701", nominal: 5_000_000 }],
        pembayaran: [{ cara: "tunai", nominal: 3_000_000 }, { cara: "giro", nominal: 2_000_000, giroNomor: "ZX 700123", giroJatuhTempo: "2027-02-20", fotoUrl: FOTO(9) }] }, { 9701: 5_000_000 });
    const menunggu = async (sisa: number) => [...await nota.menungguPostingFaktur(new Map([[9701, sisa]]), H3)];
    assert.deepEqual(await menunggu(5_000_000), [[9701, 5_000_000]]);
    const lembar = JSON.stringify({ kunci: "ZX700123", sales: [{ orang: "S-A", toko: "C-B1", tanggal: H3, nomor: "ZX 700123" }], pelunasan: [] });
    const tandai = (kunci: string, jenis: string) => pool.query("INSERT INTO giro_event (kunci, jenis, lembar) VALUES ($1, $2, $3)", [kunci, jenis, lembar]);
    await tandai("700123", "disetor"); await tandai("700123", "ditolak"); await tandai("ZY700123", "cair");
    assert.deepEqual(await menunggu(5_000_000), [[9701, 3_000_000]], "belum diposting: tinggal tunai yang menunggu, Rp 2 juta ditagih lagi");
    await pool.query("INSERT INTO kasir_pelunasan VALUES ('DB', 1, 'BANK_CHEQUE', 'BG BCA ZX 700123')");
    await pool.query("INSERT INTO kasir_pelunasan_faktur VALUES ('DB', 1, 9701, 2000000)");
    assert.deepEqual(await menunggu(3_000_000), [[9701, 3_000_000]], "giro diposting, tunai belum: tunai tetap menunggu, tidak ditagih dua kali");
    assert.deepEqual(await menunggu(0), [], "keduanya diposting, giro belum dibatalkan");
    await pool.query("DELETE FROM kasir_pelunasan");
    assert.deepEqual(await menunggu(5_000_000), [[9701, 3_000_000]], "pelunasan giro dibatalkan, tunai belum diposting: Rp 2 juta ditagih lagi");
    assert.deepEqual(await menunggu(2_000_000), [], "pelunasan giro dibatalkan, tunai diposting: sisa Rp 2 juta terbuka penuh");
    await tandai("700123", "batal");
    assert.deepEqual(await menunggu(5_000_000), [[9701, 5_000_000]]);
});

test("Form Tagihan: uang yang menunggu posting gagal dibaca = galat, bukan tampil seolah belum ada uang diterima", { skip: pgSkip }, async (t) => {
    const { db } = await import("../db.ts");
    const [f] = (await pool.query("SELECT tanggal::text FROM form_tagihan f JOIN form_tagihan_nota n ON n.form_id = f.id LIMIT 1")).rows;
    assert.ok(f, "ada form dari uji sebelumnya");
    t.mock.method(db, "execute", async () => { throw new Error("basis data sibuk"); });
    await assert.rejects(nota.muatFormTagihan(f.tanggal), /sibuk/);
});
