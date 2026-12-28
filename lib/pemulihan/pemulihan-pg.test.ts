/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) kunjungan susulan + Pusat Pemulihan (owner 23 Des 2026), lewat titik masuk asli. SKEMA
 * SEKALI-PAKAI (disalin LIKE public.*, + 0051 0052 0056 0057 0058; DROP di akhir). Yang dijaga: uang yang sudah diposting tidak dihitung dua kali,
 * uang lain tidak ikut terhitung, koreksi Sales tidak hilang, sahkan dan tolak tidak berjalan bersamaan, jam kejadian asli, pemeriksa bukan pencatat, nomor formulir tidak kembar, gangguan tidak bisa ditutup sebelum tuntas. Accurate
 * dipalsukan lewat globalThis.fetch (sales-invoice/detail.do). Tanpa env dilewati. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { UPLOAD_DIR } from "../form-kontrol/uploads.ts";
import { pasangKunjungan } from "../form-kontrol/uji-skema.ts";
import { periksaSusulan, type IsianSusulan, type JalurKunjungan } from "../form-kontrol/susulan.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const TABEL = ["tawaran_item_super", "sales_profile", "jks_master", "ao_control_daily", "kunjungan_luar_rute", "noo_toko", "toko_koordinat", "pengajuan_lokasi", "customer", "branch", "accurate_employee", "sales_invoice",
    "form_tagihan", "form_tagihan_nota", "kontrol_audit_log", "wajah_acuan", "no_order_reason", "sync_state", "accurate_oauth_session", "item", "item_selling_price", "promo_rule", "promo_outlet", "omzet_barang_hari", "omzet_hari_status", "stok_toko_kunjungan", "item_super"];
const skema = `uji_p05_${randomUUID().slice(0, 8)}`, H = "2026-12-22", HARI_INI = "2026-12-23"; // H = Selasa
const berkas = `${randomUUID()}.jpg`, FOTO = `/api/uploads/form-kontrol/${berkas}`;
const SALES = { id: "u1", nama: "SALES A" }, SPV = { id: "u9", nama: "SPV A" }, ADMIN = { id: "u8", nama: "ADMIN" };
/** Accurate palsu: faktur -> pelanggan, nilai, sisa sekarang, riwayat pelunasan. `mati` = tidak menjawab. */
const accurate = new Map<number, { cust: number; nilai: number; sisa: number; riwayat: { nomor: string; tanggal: string; nilai: number; batal?: boolean }[] }>();
let mati = false;
const fetchAsli = globalThis.fetch;
const palsu = (async (alamat: string | URL) => {
    const u = new URL(String(alamat)), id = Number(u.searchParams.get("id")), f = accurate.get(id);
    if (mati || !u.pathname.endsWith("/sales-invoice/detail.do")) return new Response("{}", { status: 500 });
    return Response.json(f ? { s: true, d: { id, number: `INV/2612/P${id}`, transDate: "01/12/2026", dueDate: "31/12/2026", totalAmount: f.nilai, primeOwing: f.sisa, customer: { id: f.cust },
        receiptHistory: f.riwayat.map((r) => ({ historyNumber: r.nomor, historyDate: r.tanggal, historyAmount: r.nilai, historyPaymentName: "Tunai", historyIsVoidReceipt: r.batal === true })) } } : { s: false, d: ["Faktur Penjualan tidak tepat."] });
}) as typeof fetch;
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
    Object.assign(process.env, { ACCURATE_SYNC_USER_ID: "uji-p05", ACCURATE_TOKEN_ENCRYPTION_KEY: "kunci-uji-p05" });
    await (await import("../accurate-session.ts")).upsertAccurateSession("uji-p05", { accessToken: "t", sessionHost: "http://accurate.uji", sessionId: "s", databaseId: "db" });
    globalThis.fetch = palsu;
    // Sudah diposting Incaso sesudah kunjungan: 400.000 dari faktur 9501, dan 300.000 = seluruh faktur 9503. P.0 = pelunasan sebelum hari kunjungan, P.X = batal.
    accurate.set(9501, { cust: 11, nilai: 1_000_000, sisa: 600_000, riwayat: [{ nomor: "P.1", tanggal: "22/12/2026", nilai: 400_000 }, { nomor: "P.X", tanggal: "23/12/2026", nilai: 50_000, batal: true }] });
    accurate.set(9502, { cust: 12, nilai: 700_000, sisa: 700_000, riwayat: [] });
    accurate.set(9503, { cust: 13, nilai: 350_000, sisa: 0, riwayat: [{ nomor: "P.0", tanggal: "10/12/2026", nilai: 50_000 }, { nomor: "P.2", tanggal: "23/12/2026", nilai: 300_000 }] });
    [s, p, nota] = [await import("../form-kontrol/susulan-db.ts"), await import("./db.ts"), await import("../form-kontrol/nota-db.ts")];
});
after(async () => {
    if (!PG_URL) return;
    globalThis.fetch = fetchAsli;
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
const versi = async (id: string) => (await pool.query("SELECT diterima_pada AS d FROM kunjungan_susulan WHERE id = $1", [id])).rows[0]?.d?.toISOString() ?? "";
const kunciPelunasan = async (id: string) => { const h = await s.pelunasanSusulan(id, { kode: null, oleh: SPV }); return "faktur" in h ? h.faktur.flatMap((f) => f.pelunasan.map((x) => x.kunci)) : []; };
/** Sahkan seperti layar SPV: membaca pelunasan, `milik` = nomor pelunasan yang dicentang. */
const putus = async (id: string, { milik = [], ...o }: { milik?: string[]; [k: string]: unknown } = {}, oleh = SPV, kode: string[] | null = ["S-A"]) => {
    const dilihat = await kunciPelunasan(id);
    return s.putuskanSusulan({ id, putusan: "disahkan", versi: await versi(id), catatan: null, pelunasan: { dilihat, milik: dilihat.filter((k) => milik.some((m) => k.endsWith(`|${m}`))) }, ...o }, { kode, oleh, hariIni: HARI_INI, cookie: null });
};
const kosongkan = () => pool.query("DELETE FROM ao_control_daily; DELETE FROM kunjungan_susulan; DELETE FROM pengajuan_lokasi");
const menunggu = async (id: number) => (await nota.menungguPostingFaktur(new Map([[id, accurate.get(id)!.sisa]]), HARI_INI)).get(id) ?? 0;
/** Ubah satu langkah kiriman, atau tambah langkah baru di akhir. */
const ubah = (isi: IsianSusulan, jalur: JalurKunjungan, body: Record<string, unknown>) => { for (const l of isi.langkah) if (l.jalur === jalur) l.body = { ...l.body, ...body }; return isi; };
const hasilnya = (h: object) => ("hasil" in h ? (h.hasil as { hasil: string }[]).map((x) => x.hasil) : [JSON.stringify(h)]);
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
    assert.deepEqual([r.uang, r.uangServer, r.kurang], [[{ fakturId: 9501, nomor: "INV/2612/P9501", nominal: 400_000 }], null, []]);
    assert.deepEqual(r.langkah.map((l) => l.keadaan), ["baru", "baru", "baru", "baru"]);
    const f = await s.pelunasanSusulan(isi.id, { kode: ["S-A"], oleh: SPV });
    assert.ok("faktur" in f);
    assert.deepEqual(f.faktur, [{ fakturId: 9501, nomor: "INV/2612/P9501", nominal: 400_000, sisa: 600_000, pelunasan: [{ kunci: "9501|P.1", nomor: "P.1", tanggal: H, cara: "Tunai", nilai: 400_000 }] }], "yang batal tidak ikut");
    assert.equal(kodeGalat(await s.pelunasanSusulan(isi.id, { kode: ["S-Z"], oleh: SPV })), "SUSULAN_TIDAK_ADA");
    assert.deepEqual(await s.daftarSusulan([], HARI_INI), []);
    assert.equal((await s.daftarSusulan(null, HARI_INI, "u1")).length, 1);
    assert.equal((await s.daftarSusulan(null, HARI_INI, "u8")).length, 0);
});
test("susulan disahkan: jam ponsel dipakai, petugas = pengirim, uang yang sudah diposting tidak menunggu posting lagi", { skip }, async () => {
    const [{ id }] = await s.daftarSusulan(["S-A"], HARI_INI), h = await putus(id, { milik: ["P.1"] });
    assert.ok("status" in h && h.status === "disahkan", JSON.stringify(h));
    assert.deepEqual(h.hasil.map((x) => x.hasil), ["tersimpan", "tersimpan", "tersimpan", "tersimpan"]);
    const a = await ao("C-A1");
    assert.equal(new Date(a.checkin_at).toISOString(), jam("08:00"));
    assert.equal(new Date(a.checkout_at).toISOString(), jam("08:20"));
    assert.equal(new Date(a.checkin_terkirim_at).toISOString(), await versi(id), "jam tiba = saat kiriman sampai, bukan saat disahkan");
    assert.equal(a.petugas_id, "u1");
    assert.deepEqual([a.tagih_nota[0].sisaAwal, a.tagih_nota[0].diposting], [600_000, 400_000]);
    assert.equal(await menunggu(9501), 0);
    assert.equal(kodeGalat(await putus(id)), "SUDAH_DIPUTUS");
});
test("susulan: nota yang sudah lunas butuh pelunasannya dipilih; langkah yang sudah ada tidak ditimpa", { skip }, async () => {
    const isi = kiriman("C-D1", { fakturId: 9503, nominal: 300_000 });
    await s.simpanSusulan(isi, SALES);
    const tanpa = await putus(isi.id);
    assert.ok("status" in tanpa && tanpa.status === "menunggu");
    assert.match(tanpa.hasil[2].pesan!, /sudah lunas di Accurate/);
    const h = await putus(isi.id, { milik: ["P.2"] });
    assert.ok("hasil" in h && h.status === "disahkan", JSON.stringify(h));
    assert.deepEqual((await kunciPelunasan(isi.id)), [], "sudah diputus: tidak ditanya lagi");
    assert.equal(await menunggu(9503), 0);
    const lagi = kiriman("C-D1", { fakturId: 9503, nominal: 300_000 });
    await s.simpanSusulan(lagi, SALES);
    const h2 = await putus(lagi.id);
    assert.deepEqual([...new Set(hasilnya(h2))], ["sudah_ada"]);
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
    assert.deepEqual(h2.hasil.map((x) => x.hasil), ["tersimpan", "tersimpan", "tanpa_tagih", "tersimpan"]);
    assert.equal((await ao("C-B1")).tagih_status, null);
});
test("susulan: koreksi Sales yang terakhir berlaku; koreksi lebih baru dari server mengganti, uang lama yang berbeda ditahan", { skip }, async () => {
    await kosongkan();
    const isi = kiriman("C-B1", { fakturId: 9502, nominal: 500_000 }), i = isi.langkah.findIndex((l) => l.jalur === "ao-control"), benar = isi.langkah[i];
    isi.langkah.splice(i, 0, { ...benar, dibuatPada: jam("07:55"), body: { ...benar.body, tagihan: { status: "tidak_tertagih", alasan: "LAINNYA", catatan: "belum bayar" } } });
    await s.simpanSusulan(isi, SALES);
    assert.deepEqual((await s.daftarSusulan(null, HARI_INI))[0].langkah.map((l) => l.keadaan), ["baru", "baru", "diganti", "baru", "baru"]);
    assert.deepEqual(hasilnya(await putus(isi.id)), ["tersimpan", "tersimpan", "tersimpan", "tersimpan"]);
    assert.deepEqual([(await ao("C-B1")).tagih_status, Number((await ao("C-B1")).tagih_nominal)], ["tertagih", 500_000]);
    assert.equal(await menunggu(9502), 500_000);
    // Server sudah berisi 500.000 (dicatat saat disahkan); kiriman lain yang lebih lama membawa 200.000 -> tidak ditimpa, tidak dibuang diam-diam.
    const lama = kiriman("C-B1", { fakturId: 9502, nominal: 200_000 });
    await s.simpanSusulan(lama, SALES);
    const h = await putus(lama.id);
    assert.ok("status" in h && h.status === "menunggu");
    assert.match(h.hasil[2].pesan!, /Server sudah mencatat uang Rp 500\.000/);
    assert.equal((await s.daftarSusulan(null, HARI_INI))[0].uangServer, 500_000);
    assert.deepEqual(hasilnya(await putus(lama.id, { tanpaTagih: true, catatan: "sudah dicek Kasir" })), ["sudah_ada", "sudah_ada", "tanpa_tagih", "sudah_ada"]);
    // Koreksi yang dibuat di ponsel SESUDAH server mencatat 500.000.
    await pool.query("UPDATE ao_control_daily SET updated_at = $1::timestamp", [`${H} 07:00:00`]);
    const koreksi = kiriman("C-B1", { fakturId: 9502, nominal: 300_000 });
    await s.simpanSusulan(koreksi, SALES);
    assert.deepEqual(hasilnya(await putus(koreksi.id)), ["sudah_ada", "sudah_ada", "tersimpan", "sudah_ada"]);
    assert.equal(Number((await ao("C-B1")).tagih_nominal), 300_000);
});
test("susulan: hasil kunjungan sudah ada di server tanpa uang = hanya uangnya ditambahkan", { skip }, async () => {
    await kosongkan();
    await pool.query(`INSERT INTO ao_control_daily (id, sales_code, cust_code, principle, date, period_month, period_year, status, tujuan, checkin_at, created_at, updated_at) VALUES ('x1', 'S-A', 'C-B1', 'CUSSONS', $1, 12, 2026, 'not_order', 'cek_outlet', now(), now(), now())`, [H]);
    const isi = kiriman("C-B1", { fakturId: 9502, nominal: 100_000 });
    await s.simpanSusulan(isi, SALES);
    assert.deepEqual(hasilnya(await putus(isi.id)), ["sudah_ada", "tersimpan", "tersimpan", "tersimpan"]);
    const a = await ao("C-B1");
    assert.deepEqual([a.status, a.tujuan, a.no_order_reason_code, Number(a.tagih_nominal)], ["not_order", "cek_outlet", null, 100_000]);
});
test("susulan: pelunasan pada hari yang sama dari uang lain tidak mengurangi uang yang menunggu posting", { skip }, async () => {
    await kosongkan();
    const isi = kiriman("C-A1", { fakturId: 9501, nominal: 600_000 }); // toko transfer 400.000 pagi harinya (P.1), Sales menerima sisanya
    await s.simpanSusulan(isi, SALES);
    assert.deepEqual(await s.uangSusulanMenunggu("C-A1", "CUSSONS"), { 9501: 600_000 });
    const h = await putus(isi.id);
    assert.ok("status" in h && h.status === "disahkan", JSON.stringify(h));
    assert.equal(await menunggu(9501), 600_000);
    assert.deepEqual(await s.uangSusulanMenunggu("C-A1", "CUSSONS"), {});
});
test("susulan: pelunasan berubah sejak dilihat SPV atau Accurate mati = uang belum ditulis, bisa diulang tanpa mengulang yang tersimpan", { skip }, async () => {
    await kosongkan();
    const isi = kiriman("C-A1", { fakturId: 9501, nominal: 400_000 });
    await s.simpanSusulan(isi, SALES);
    const h = await putus(isi.id, { pelunasan: { dilihat: [], milik: [] } });
    assert.deepEqual(hasilnya(h), ["tersimpan", "tersimpan", "gagal", "gagal"]);
    assert.match(("hasil" in h && h.hasil[2].pesan) || "", /berbeda dari yang tampil/);
    mati = true;
    assert.equal(kodeGalat(await s.pelunasanSusulan(isi.id, { kode: null, oleh: SPV })), "NOTA_TIDAK_TERBACA");
    assert.match(JSON.stringify(await putus(isi.id)), /tidak terbaca dari Accurate/);
    mati = false;
    const sebelum = (await ao("C-A1")).checkin_at;
    assert.deepEqual(hasilnya(await putus(isi.id, { milik: ["P.1"] })), ["tersimpan", "tersimpan", "tersimpan", "tersimpan"]);
    assert.deepEqual((await ao("C-A1")).checkin_at, sebelum);
    assert.equal(await menunggu(9501), 0);
});
test("susulan: sahkan dan tolak bersamaan = satu yang jalan; versi lama dan uang yang sudah tercatat ditahan", { skip }, async () => {
    await kosongkan();
    const isi = kiriman("C-A1", { fakturId: 9501, nominal: 100_000 });
    await s.simpanSusulan(isi, SALES);
    const [a, b] = await Promise.all([putus(isi.id), putus(isi.id, { putusan: "ditolak", catatan: "bukan kunjungan sah" }, ADMIN, null)]);
    assert.equal([a, b].filter((x) => "status" in x).length, 1, JSON.stringify([a, b]));
    assert.ok([a, b].some((x) => ["SEDANG_DIPROSES", "SUDAH_DIPUTUS"].includes(kodeGalat(x))));
    const st = (await pool.query("SELECT status, dikerjakan_pada FROM kunjungan_susulan WHERE id = $1", [isi.id])).rows[0];
    assert.deepEqual([st.status === "disahkan", st.dikerjakan_pada], [Boolean(await ao("C-A1")), null]);
    const lain = kiriman("C-B1");
    await s.simpanSusulan(lain, SALES);
    assert.equal(kodeGalat(await putus(lain.id, { versi: "2026-12-22T00:00:00.000Z" })), "SUSULAN_BERUBAH");
    await pool.query("UPDATE kunjungan_susulan SET dikerjakan_pada = now() WHERE id = $1", [lain.id]);
    assert.equal(kodeGalat(await putus(lain.id)), "SEDANG_DIPROSES");
    await pool.query("UPDATE kunjungan_susulan SET dikerjakan_pada = now() - interval '6 minutes' WHERE id = $1", [lain.id]);
    assert.deepEqual(hasilnya(await putus(lain.id)), ["tersimpan", "tersimpan", "tersimpan", "tersimpan"], "kunci dari proses yang mati lepas sendiri");
    const setengah = kiriman("C-D1", { fakturId: 9503, nominal: 300_000 });
    await s.simpanSusulan(setengah, SALES);
    await pool.query("UPDATE kunjungan_susulan SET hasil = $2 WHERE id = $1", [setengah.id, JSON.stringify([{ jalur: "ao-control", hasil: "gagal", ditulis: { pada: jam("08:00"), uang: 300_000 } }])]);
    assert.equal(kodeGalat(await putus(setengah.id, { putusan: "ditolak", catatan: "tidak jadi" })), "UANG_TERCATAT");
});
test("susulan: akun lokasi bebas, tanpa GPS, tanpa foto, dan jam ponsel salah tetap bisa disahkan; bukti kurang butuh alasan", { skip }, async () => {
    await kosongkan();
    const tanpaTitik = (isi: IsianSusulan) => ubah(ubah(isi, "checkin", { lat: null, lng: null, accuracy: null }), "checkout", { lat: null, lng: null, accuracy: null });
    const bebas = tanpaTitik(kiriman("C-A1"));
    await s.simpanSusulan(bebas, SALES, true);
    assert.deepEqual(hasilnya(await putus(bebas.id)), ["tersimpan", "tersimpan", "tersimpan", "tersimpan"]);
    assert.equal((await ao("C-A1")).gps_flag, "lokasi_bebas");
    const kurang = ubah(tanpaTitik(kiriman("C-B1")), "checkin", { photoUrl: "", waktuPerangkat: "2027-01-05T00:00:00.000Z" });
    await s.simpanSusulan(kurang, SALES);
    assert.equal(kodeGalat(await putus(kurang.id)), "ALASAN_KOSONG");
    assert.equal(await ao("C-B1"), undefined, "alasan diperiksa sebelum menulis");
    assert.deepEqual(hasilnya(await putus(kurang.id, { catatan: "dikonfirmasi pemilik toko" })), ["tersimpan", "tersimpan", "tersimpan", "tersimpan"]);
    const a = await ao("C-B1");
    assert.deepEqual([a.gps_flag, a.checkin_photo_url, new Date(a.checkin_at).toISOString()], ["tanpa_lokasi", null, await versi(kurang.id)]);
    // Di luar radius titik toko + alasan Sales terlalu pendek: tidak macet, pengajuan ke IT tetap tercatat.
    await pool.query("INSERT INTO toko_koordinat (cust_code, lat, lng, status, diperbarui_oleh) VALUES ('C-D1', -5.2, 119.5, 'fix', 'uji')");
    const jauh = ubah(kiriman("C-D1"), "checkin", { alasanLuarRadius: "macet" });
    await s.simpanSusulan(jauh, SALES);
    assert.deepEqual(hasilnya(await putus(jauh.id)), ["tersimpan", "tersimpan", "tersimpan", "tersimpan"]);
    assert.match((await pool.query("SELECT alasan FROM pengajuan_lokasi WHERE tahap = 'checkin'")).rows[0].alasan, /^macet\. Kunjungan susulan/);
});
test("susulan: barang yang tidak ada di riwayat toko dilewati, hitungan barang lain tetap tercatat dan SPV diberi tahu", { skip }, async () => {
    await kosongkan();
    await pool.query("INSERT INTO omzet_hari_status (tanggal, faktur, tanpa_rincian, sidik, dihitung_pada) VALUES ('2026-12-20', 1, 0, 'x', now())");
    await pool.query("INSERT INTO omzet_barang_hari (cabang, salesman_id, faktur, customer_no, item_no, tanggal, qty, dpp) VALUES ('CUSSONS', 101, 1, 'C-A1-CS', 'SB', '2026-12-01', 10, 1000)");
    const isi = ubah(kiriman("C-A1"), "stok", { stok: [{ kode: "SB", stok: 3 }, { kode: "HILANG", stok: 5 }] });
    await s.simpanSusulan(isi, SALES);
    const h = await putus(isi.id);
    assert.deepEqual(hasilnya(h), ["tersimpan", "tersimpan", "tersimpan", "tersimpan"]);
    assert.deepEqual((await pool.query("SELECT kode_barang, stok::int AS stok FROM stok_toko_kunjungan")).rows, [{ kode_barang: "SB", stok: 3 }]);
    assert.match(("hasil" in h && h.hasil[1].pesan) || "", /^1 barang tidak ada di riwayat toko, stoknya tidak dicatat: HILANG$/);
});
test("susulan: galat di tengah sesudah uang tertulis = tidak bisa ditolak; koreksi yang menyusul menggantikan uang itu", { skip }, async () => {
    await kosongkan();
    const isi = kiriman("C-B1", { fakturId: 9502, nominal: 100_000 });
    await s.simpanSusulan(isi, SALES);
    // Check-out melempar (bukan galat berkode): seperti basis data terputus di tengah pengesahan.
    await pool.query("CREATE FUNCTION rusak() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'putus'; END $$");
    await pool.query("CREATE TRIGGER rusak BEFORE UPDATE ON ao_control_daily FOR EACH ROW WHEN (NEW.checkout_at IS NOT NULL) EXECUTE FUNCTION rusak()");
    const h = await putus(isi.id);
    await pool.query("DROP FUNCTION rusak() CASCADE");
    assert.deepEqual(hasilnya(h), ["tersimpan", "tersimpan", "tersimpan", "gagal"]);
    assert.equal(kodeGalat(await putus(isi.id, { putusan: "ditolak", catatan: "bukan kunjungan sah" })), "UANG_TERCATAT");
    // Sales mengirim koreksi "tidak tertagih" (dibuat di ponsel sebelum percobaan itu, sampai sesudahnya): bergabung ke baris yang sama.
    const ao1 = isi.langkah.find((l) => l.jalur === "ao-control")!, koreksi = { ...isi, id: `${isi.id}-k`, langkah: [...isi.langkah, { ...ao1, dibuatPada: jam("08:30"), body: { ...ao1.body, tagihan: { status: "tidak_tertagih", alasan: "LAINNYA", catatan: "salah catat" } } }] };
    assert.deepEqual(await s.simpanSusulan(koreksi, SALES), { id: isi.id, baru: false });
    assert.equal(kodeGalat(await putus(isi.id, { putusan: "ditolak", catatan: "bukan kunjungan sah" })), "UANG_TERCATAT", "uang di server masih yang lama");
    assert.deepEqual((await s.daftarSusulan(null, HARI_INI))[0].langkah.map((l) => l.keadaan), ["sudah_ada", "sudah_ada", "diganti", "baru", "ganti"]);
    assert.deepEqual(hasilnya(await putus(isi.id)), ["tersimpan", "tersimpan", "tersimpan", "tersimpan"]);
    assert.deepEqual([(await ao("C-B1")).tagih_status, (await ao("C-B1")).tagih_nominal], ["tidak_tertagih", null]);
});
test("susulan: 'tidak tertagih' yang sampai sesudah uangnya disahkan ditahan, tidak hilang diam-diam", { skip }, async () => {
    await kosongkan();
    const isi = kiriman("C-B1", { fakturId: 9502, nominal: 100_000 });
    await s.simpanSusulan(isi, SALES);
    await putus(isi.id);
    const lagi = ubah(kiriman("C-B1"), "ao-control", { tagihan: { status: "tidak_tertagih", alasan: "LAINNYA", catatan: "salah catat" } });
    await s.simpanSusulan(lagi, SALES);
    const h = await putus(lagi.id);
    assert.deepEqual(hasilnya(h), ["sudah_ada", "sudah_ada", "gagal", "gagal"]);
    assert.match(("hasil" in h && h.hasil[2].pesan) || "", /Rp 100\.000 untuk kunjungan ini, kiriman ini tidak tertagih/);
    assert.deepEqual(hasilnya(await putus(lagi.id, { tanpaTagih: true, catatan: "uangnya memang ada" })), ["sudah_ada", "sudah_ada", "tanpa_tagih", "sudah_ada"]);
    assert.equal(Number((await ao("C-B1")).tagih_nominal), 100_000);
});
test("susulan: pelunasan yang sudah diakui kunjungan lain diberi tanda; putusan kunjungan lama tetap terlihat Sales 14 hari", { skip }, async () => {
    await kosongkan();
    const satu = kiriman("C-A1", { fakturId: 9501, nominal: 100_000 });
    await s.simpanSusulan(satu, SALES);
    await putus(satu.id, { milik: ["P.1"] });
    await pool.query("DELETE FROM ao_control_daily");
    const dua = kiriman("C-A1", { fakturId: 9501, nominal: 200_000 });
    await s.simpanSusulan(dua, SALES);
    const f = await s.pelunasanSusulan(dua.id, { kode: null, oleh: SPV });
    assert.deepEqual("faktur" in f && f.faktur[0].pelunasan.map((x) => x.dipakai), [`TOKO A1 ${H}`]);
    // Uangnya gagal tertulis (check-in dan stok berhasil): pelunasannya tidak dianggap sudah diakui.
    await pool.query("UPDATE kunjungan_susulan SET status = 'menunggu', hasil = NULL, diputus_pada = NULL, diputus_oleh = NULL, diputus_nama = NULL WHERE id = $1", [satu.id]);
    await pool.query("CREATE FUNCTION rusak() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'putus'; END $$");
    await pool.query("CREATE TRIGGER rusak BEFORE UPDATE ON ao_control_daily FOR EACH ROW WHEN (NEW.tagih_nominal IS NOT NULL) EXECUTE FUNCTION rusak()");
    assert.deepEqual(hasilnya(await putus(satu.id, { milik: ["P.1"] })), ["tersimpan", "tersimpan", "gagal", "gagal"]);
    await pool.query("DROP FUNCTION rusak() CASCADE");
    const g = await s.pelunasanSusulan(dua.id, { kode: null, oleh: SPV });
    assert.deepEqual("faktur" in g && g.faktur[0].pelunasan.map((x) => x.dipakai), [undefined]);
    await putus(dua.id, { putusan: "ditolak", catatan: "bukan kunjungan sah" });
    await pool.query("UPDATE kunjungan_susulan SET tanggal = '2026-11-25' WHERE id = $1", [dua.id]);
    assert.ok((await s.daftarSusulan(null, HARI_INI, SALES.id)).some((r) => r.id === dua.id && r.status === "ditolak"));
});
test("susulan: kiriman kedua untuk kunjungan yang sama digabung selama belum diputus", { skip }, async () => {
    await kosongkan();
    const isi = kiriman("C-A1"), awal = { ...isi, langkah: isi.langkah.slice(0, 2) }, lengkap = { ...isi, id: `${isi.id}-b` };
    await s.simpanSusulan(awal, SALES);
    const h = [{ jalur: "checkin", hasil: "tersimpan", pada: jam("08:00") }];
    await pool.query("UPDATE kunjungan_susulan SET hasil = $1", [JSON.stringify(h)]);
    assert.deepEqual(await s.simpanSusulan(lengkap, SALES), { id: isi.id, baru: false });
    assert.deepEqual(await s.simpanSusulan(lengkap, SALES), { id: isi.id, baru: false });
    const { rows } = await pool.query("SELECT jsonb_array_length(langkah) AS n, hasil FROM kunjungan_susulan");
    assert.deepEqual(rows, [{ n: 4, hasil: h }], "hasil percobaan lama tidak hilang");
    await s.simpanSusulan({ ...lengkap, id: `${isi.id}-c` }, ADMIN);
    assert.equal((await pool.query("SELECT 1 FROM kunjungan_susulan")).rowCount, 2, "pengirim lain = baris sendiri");
    await kosongkan();
    await s.simpanSusulan(kiriman("C-A1", { fakturId: 9501, nominal: 400_000 }), SALES);
    const [{ id }] = await s.daftarSusulan(["S-A"], HARI_INI);
    await putus(id, { milik: ["P.1"] });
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
