/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) kunjungan susulan + Pusat Pemulihan (owner 23 Des 2026), lewat titik masuk asli. SKEMA
 * SEKALI-PAKAI (disalin LIKE public.*, + 0051 0052 0056 0057 0058; DROP di akhir). Yang dijaga: uang yang sudah diposting tidak dihitung dua kali,
 * jam kejadian asli, pemeriksa bukan pencatat, nomor formulir tidak kembar, gangguan tidak bisa ditutup sebelum tuntas. Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { UPLOAD_DIR } from "../form-kontrol/uploads.ts";
import { pasangKunjungan } from "../form-kontrol/uji-skema.ts";
import { periksaSusulan } from "../form-kontrol/susulan.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["sales_profile", "jks_master", "ao_control_daily", "kunjungan_luar_rute", "noo_toko", "toko_koordinat", "pengajuan_lokasi", "customer", "branch", "accurate_employee", "sales_invoice",
    "form_tagihan", "form_tagihan_nota", "kontrol_audit_log", "wajah_acuan", "no_order_reason", "sync_state"];
const skema = `uji_p05_${randomUUID().slice(0, 8)}`, H = "2026-12-22", HARI_INI = "2026-12-23"; // H = Selasa
const berkas = `${randomUUID()}.jpg`, FOTO = `/api/uploads/form-kontrol/${berkas}`;
const SALES = { id: "u1", nama: "SALES A" }, SPV = { id: "u9", nama: "SPV A" }, ADMIN = { id: "u8", nama: "ADMIN" };
let admin: Pool, pool: Pool, s: typeof import("../form-kontrol/susulan-db.ts"), p: typeof import("./db.ts"), nota: typeof import("../form-kontrol/nota-db.ts");

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) if ((await admin.query("SELECT to_regclass($1) AS ada", [`public.${t}`])).rows[0].ada) await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    const u = new URL(PG_URL);
    u.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: u.toString(), max: 2 });
    await pasangKunjungan(pool);
    await pool.query("CREATE TABLE giro_event (id bigserial PRIMARY KEY, kunci text NOT NULL, jenis text NOT NULL, lembar jsonb NOT NULL)");
    await pool.query("CREATE TABLE kasir_pelunasan (database_id text, pelunasan_id bigint, nomor text, tanggal date, metode text, cheque_no text)");
    await pool.query("CREATE TABLE kasir_pelunasan_faktur (database_id text, pelunasan_id bigint, faktur_id bigint, nomor_faktur text, invoice_payment numeric(18,2))");
    await pool.query(`INSERT INTO branch (id, name, default_branch, suspended, raw_data, last_update) VALUES (1, 'CUSSONS', false, false, '{}', '')`);
    await pool.query(`INSERT INTO accurate_employee (id, number, name, branch_id, salesman, suspended, raw_data) VALUES (101, 'S-A', 'SALES A', 1, true, false, '{}')`);
    await pool.query(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, principle, branch, accurate_linked, created_at, updated_at) VALUES ('p1', 'u1', 'S-A', 'SALES A', 'CUSSONS', 'CUSSONS', true, now(), now())`);
    for (const [i, k] of ["A1", "B1", "D1"].entries()) {
        await pool.query(`INSERT INTO customer (id, "customerNo", name, raw_data, last_update, branch_id, branch_name, suspended) VALUES ($1, $2, $3, '{}', '', 1, 'CUSSONS', false)`, [11 + i, `C-${k}-CS`, `TOKO ${k}`]);
        await pool.query(`INSERT INTO jks_master (id, sales_code, sales_name, cust_code, cust_name, hari_kunjungan, minggu_pattern, principle, visit_frequency, is_active, created_at, updated_at)
            VALUES ($1, 'S-A', 'SALES A', $2, $3, 'Selasa', 'all', 'CUSSONS', 4, true, now(), now())`, [`j${k}`, `C-${k}`, `TOKO ${k}`]);
    }
    const faktur = (id: number, cust: string, nilai: number, sisa: number) => `(${id}, 'INV/2612/P${id}', '01/12/2026', '${cust}', 'TOKO', ${nilai}, ${sisa}, 'Belum Lunas', '31/12/2026', '"{}"', '', 101)`;
    await pool.query(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, total_amount, outstanding, status, due_date, raw_data, last_update, salesman_id) VALUES
        ${faktur(9501, "C-A1-CS", 1_000_000, 600_000)}, ${faktur(9502, "C-B1-CS", 700_000, 700_000)}, ${faktur(9503, "C-D1-CS", 300_000, 0)}`);
    // Sudah diposting Incaso sesudah kunjungan: 400.000 dari faktur 9501 (uang yang sama), 300.000 = seluruh faktur 9503.
    await pool.query(`INSERT INTO kasir_pelunasan VALUES ('db', 1, 'P.1', '${H}', 'CASH_OTHER', NULL), ('db', 2, 'P.2', '${HARI_INI}', 'CASH_OTHER', NULL)`);
    await pool.query("INSERT INTO kasir_pelunasan_faktur VALUES ('db', 1, 9501, 'INV/2612/P9501', 400000), ('db', 2, 9503, 'INV/2612/P9503', 300000)");
    await mkdir(UPLOAD_DIR, { recursive: true });
    await writeFile(path.join(UPLOAD_DIR, berkas), "uji");
    process.env.DATABASE_URL = u.toString();
    [s, p, nota] = [await import("../form-kontrol/susulan-db.ts"), await import("./db.ts"), await import("../form-kontrol/nota-db.ts")];
});
after(async () => {
    if (!PG_URL) return;
    await unlink(path.join(UPLOAD_DIR, berkas)).catch(() => undefined);
    await (await import("../db.ts")).pool.end().catch(() => undefined);
    await pool?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${skema} CASCADE`);
    await admin.end();
});

const jam = (h: string) => `${H}T${h}:00.000Z`;
function kiriman(custCode: string, uang?: { fakturId: number; nominal: number }) {
    const lok = { lat: -5.1, lng: 119.4, accuracy: 10, photoUrl: FOTO }, d = jam("08:00");
    const h = periksaSusulan({ id: `uji-${custCode}-${randomUUID()}`, salesCode: "S-A", custCode, principle: "CUSSONS", date: H, langkah: [
        { jalur: "checkin", body: { ...lok, waktuPerangkat: jam("08:00") }, dibuatPada: d }, { jalur: "stok", body: { stok: [], lewat: null, waktuPerangkat: jam("08:05") }, dibuatPada: d },
        { jalur: "ao-control", body: { status: "not_order", noOrderReasonCode: "R01", isVisited: true, ...(uang ? { tagihan: { status: "tertagih", nominal: uang.nominal, cara: "tunai", fotoUrl: FOTO,
            nota: [{ fakturId: uang.fakturId, nomor: `INV/2612/P${uang.fakturId}`, nominal: uang.nominal }] } } : {}) }, dibuatPada: d },
        { jalur: "checkout", body: { ...lok, waktuPerangkat: jam("08:20") }, dibuatPada: d }] }, HARI_INI, new Date(`${HARI_INI}T01:00:00Z`));
    assert.ok("isi" in h, JSON.stringify(h));
    return h.isi;
}
const putus = (id: string, o: object = {}, oleh = SPV, kode: string[] | null = ["S-A"]) => s.putuskanSusulan({ id, putusan: "disahkan", catatan: null, ...o }, { kode, oleh, hariIni: HARI_INI, cookie: null });
// Kolom jam = timestamp tanpa zona berisi UTC; dibaca mentah lewat pg ia dianggap jam lokal mesin uji.
const ao = async (k: string) => (await pool.query(`SELECT *, checkin_at AT TIME ZONE 'UTC' AS checkin_at, checkout_at AT TIME ZONE 'UTC' AS checkout_at,
    checkin_terkirim_at AT TIME ZONE 'UTC' AS checkin_terkirim_at FROM ao_control_daily WHERE cust_code = $1`, [k])).rows[0];
const kodeGalat = (h: object) => ("galat" in h ? (h.galat as { kode: string }).kode : JSON.stringify(h));

test("susulan: tidak jadi kunjungan sebelum disahkan; idempoten; pemeriksa bukan pengirim dan harus dalam cakupan", { skip }, async () => {
    const isi = kiriman("C-A1", { fakturId: 9501, nominal: 400_000 });
    assert.deepEqual(await s.simpanSusulan(isi, SALES), { id: isi.id, baru: true });
    assert.deepEqual(await s.simpanSusulan(isi, SALES), { id: isi.id, baru: false });
    assert.equal(kodeGalat(await s.simpanSusulan(isi, ADMIN)), "ID_DIPAKAI");
    assert.equal(await ao("C-A1"), undefined);
    assert.equal(kodeGalat(await putus(isi.id, {}, SALES)), "PEMERIKSA_SAMA");
    assert.equal(kodeGalat(await putus(isi.id, {}, SPV, ["S-Z"])), "SUSULAN_TIDAK_ADA");
    const [r] = await s.daftarSusulan(["S-A"], HARI_INI);
    assert.deepEqual(r.uang, [{ nomor: "INV/2612/P9501", nominal: 400_000, sisaSaatItu: 1_000_000, dipostingSejak: 400_000 }]);
    assert.deepEqual(await s.daftarSusulan([], HARI_INI), []);
    assert.equal((await s.daftarSusulan(null, HARI_INI, "u1")).length, 1);
    assert.equal((await s.daftarSusulan(null, HARI_INI, "u8")).length, 0);
});
test("susulan disahkan: jam ponsel dipakai, petugas = pengirim, uang yang sudah diposting tidak menunggu posting lagi", { skip }, async () => {
    const [{ id }] = await s.daftarSusulan(["S-A"], HARI_INI), h = await putus(id);
    assert.ok("status" in h && h.status === "disahkan", JSON.stringify(h));
    assert.deepEqual(h.hasil.map((x) => x.hasil), ["tersimpan", "tersimpan", "tersimpan", "tersimpan"]);
    const a = await ao("C-A1");
    assert.equal(new Date(a.checkin_at).toISOString(), jam("08:00"));
    assert.equal(new Date(a.checkout_at).toISOString(), jam("08:20"));
    assert.ok(new Date(a.checkin_terkirim_at).getTime() > Date.parse(jam("08:20")), "jam tiba terpisah");
    assert.equal(a.petugas_id, "u1");
    assert.equal(a.tagih_nota[0].sisaAwal, 1_000_000);
    const m = await nota.menungguPostingFaktur(new Map([[9501, 600_000]]), HARI_INI);
    assert.equal(m.get(9501) ?? 0, 0);
    assert.equal(kodeGalat(await putus(id)), "SUDAH_DIPUTUS");
});
test("susulan: nota yang sudah lunas sejak itu tetap diterima; langkah yang sudah ada tidak ditimpa", { skip }, async () => {
    const isi = kiriman("C-D1", { fakturId: 9503, nominal: 300_000 });
    await s.simpanSusulan(isi, SALES);
    const h = await putus(isi.id);
    assert.ok("hasil" in h && h.status === "disahkan", JSON.stringify(h));
    assert.equal(((await nota.menungguPostingFaktur(new Map([[9503, 0]]), HARI_INI)).get(9503)) ?? 0, 0);
    const lagi = { ...kiriman("C-D1", { fakturId: 9503, nominal: 300_000 }) };
    await s.simpanSusulan(lagi, SALES);
    const h2 = await putus(lagi.id);
    assert.ok("hasil" in h2);
    assert.deepEqual([...new Set(h2.hasil.map((x) => x.hasil))], ["sudah_ada"]);
});
test("susulan: uang tidak cocok = tetap menunggu dengan sebabnya, lalu bisa disahkan tanpa uang beralasan", { skip }, async () => {
    const isi = kiriman("C-B1", { fakturId: 9501, nominal: 100_000 }); // faktur toko lain
    await s.simpanSusulan(isi, SALES);
    const h = await putus(isi.id);
    assert.ok("hasil" in h && h.status === "menunggu");
    assert.deepEqual(h.hasil.map((x) => x.hasil), ["tersimpan", "tersimpan", "gagal", "gagal"]);
    assert.equal(kodeGalat(await putus(isi.id, { tanpaTagih: true })), "ALASAN_KOSONG");
    const h2 = await putus(isi.id, { tanpaTagih: true, catatan: "uang ditelusuri Kasir" });
    assert.ok("hasil" in h2 && h2.status === "disahkan", JSON.stringify(h2));
    assert.deepEqual(h2.hasil.map((x) => x.hasil), ["sudah_ada", "sudah_ada", "tanpa_tagih", "tersimpan"]);
    assert.equal((await ao("C-B1")).tagih_status, null);
});
test("nomor formulir: dipesan bersamaan tanpa kembar, urut per unit dan formulir", { skip }, async () => {
    const pesan = () => p.pesanNomor({ unit: "kino", formulir: "F17", jumlah: 5 }, HARI_INI, ADMIN);
    const semua = (await Promise.all([pesan(), pesan(), pesan()])).flatMap((h) => ("nomor" in h ? h.nomor : []));
    assert.equal(new Set(semua).size, 15);
    assert.deepEqual([...semua].sort().at(-1), "MAN-20261223-KINO-F17-00015");
    assert.equal(kodeGalat(await p.pesanNomor({ unit: "K", formulir: "F17", jumlah: 1 }, HARI_INI, ADMIN)), "UNIT_TIDAK_VALID");
    assert.equal(kodeGalat(await p.pesanNomor({ unit: "KINO", formulir: "F21", jumlah: 1 }, HARI_INI, ADMIN)), "FORMULIR_TIDAK_DIKENAL");
});
test("dokumen + gangguan: catat, kandidat duplikat, pemeriksa lain, baru gangguan bisa ditutup", { skip }, async () => {
    const [n1, n2, n3] = [1, 2, 3].map((i) => `MAN-20261223-KINO-F17-0000${i}`);
    const g = await p.bukaInsiden({ jenis: "accurate", keterangan: "Accurate tidak bisa dibuka", mulai: jam("00:00") }, ADMIN);
    assert.ok("id" in g);
    assert.equal(kodeGalat(await p.bukaInsiden({ jenis: "accurate", keterangan: "dobel dobel", mulai: jam("01:00") }, ADMIN)), "MASIH_BERJALAN");
    const isi = { nomor: n1, kejadianPada: jam("08:10"), pelaku: "SALES A", custCode: "C-A1", referensi: "inv/2612/p9501", nilai: 400_000, insidenId: g.id };
    assert.equal(kodeGalat(await p.catatDokumen({ ...isi, kejadianPada: "2099-01-01T00:00:00Z" }, ADMIN)), "JAM_KEJADIAN");
    assert.equal(kodeGalat(await p.catatDokumen({ ...isi, nomor: "MAN-1" }, ADMIN)), "NOMOR_TIDAK_ADA");
    assert.deepEqual(await p.catatDokumen(isi, ADMIN), { nomor: n1 });
    assert.deepEqual(await p.catatDokumen(isi, ADMIN), { nomor: n1 }, "pencatat boleh memperbaiki");
    assert.equal(kodeGalat(await p.catatDokumen(isi, SPV)), "SUDAH_DICATAT");
    const k = await p.kandidatDuplikat(n1);
    assert.ok("rows" in k);
    assert.deepEqual([...new Set(k.rows.filter((x) => x.kuat).map((x) => x.sumber))].sort(), ["Faktur", "Kunjungan", "Pelunasan"]);
    assert.ok(k.rows.every((x) => !x.nomor.includes("C-B1")), "toko lain tidak ikut");
    assert.equal(kodeGalat(await p.putuskanDokumen({ nomor: n1, putusan: "sudah_ada", hasilNomor: "P.1" }, ADMIN)), "PEMERIKSA_SAMA");
    assert.equal(kodeGalat(await p.putuskanDokumen({ nomor: n1, putusan: "sudah_ada" }, SPV)), "BUKTI_KOSONG");
    assert.ok("nomor" in await p.putuskanDokumen({ nomor: n1, putusan: "tidak_pasti", catatan: "menunggu bank" }, SPV));
    assert.equal(kodeGalat(await p.tutupInsiden({ id: g.id, evaluasi: "Server Accurate gangguan" }, SPV)), "BELUM_BISA_DITUTUP");
    assert.equal(kodeGalat(await p.pulihkanInsiden({ id: g.id, pulih: "2026-12-01T00:00:00Z" }, ADMIN)), "JAM_PULIH");
    assert.ok("id" in await p.pulihkanInsiden({ id: g.id, pulih: jam("09:00") }, ADMIN, new Date(`${HARI_INI}T01:00:00Z`)));
    assert.equal(kodeGalat(await p.tutupInsiden({ id: g.id, evaluasi: "Server Accurate gangguan" }, SPV)), "BELUM_BISA_DITUTUP");
    assert.ok("nomor" in await p.putuskanDokumen({ nomor: n1, putusan: "sudah_ada", hasilNomor: "P.1" }, SPV));
    assert.equal(kodeGalat(await p.putuskanDokumen({ nomor: n1, putusan: "diproses", hasilNomor: "P.9" }, SPV)), "SUDAH_DIPUTUS");
    assert.ok("id" in await p.tutupInsiden({ id: g.id, evaluasi: "Server Accurate gangguan" }, SPV));
    assert.equal(kodeGalat(await p.catatDokumen({ ...isi, nomor: n2 }, ADMIN)), "GANGGUAN_DITUTUP");
    assert.ok("nomor" in await p.tandaiDokumen({ nomor: n2, status: "hilang", catatan: "tercecer di jalan" }, ADMIN));
    assert.ok("nomor" in await p.catatDokumen({ ...isi, nomor: n2, insidenId: null }, ADMIN), "yang hilang ditemukan lagi");
    assert.ok("nomor" in await p.tandaiDokumen({ nomor: n3, status: "rusak", catatan: "kena hujan" }, ADMIN));
    assert.equal(kodeGalat(await p.tandaiDokumen({ nomor: n3, status: "batal", catatan: "salah cetak" }, ADMIN)), "SUDAH_DICATAT");
    const d = await p.daftarPemulihan(true);
    assert.deepEqual([d.insiden[0].dokumen, d.insiden[0].selesai], [1, 1]);
    assert.deepEqual((await p.daftarPemulihan(false)), { insiden: [], dokumen: [] });
    assert.equal((await p.insidenPeriode("2026-12-22", "2026-12-22")).length, 1);
    assert.equal((await p.insidenPeriode("2026-12-23", "2026-12-23")).length, 0);
});
