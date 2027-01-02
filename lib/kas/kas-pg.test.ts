/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) Kas dan Bank. SKEMA SEKALI-PAKAI (LIKE public.* + 0062, 0069, 0075, 0077, 0080; DROP di akhir), route ASLI, sesi Better Auth, Accurate, dan FastAPI dipalsukan.
 * Yang dijaga: saldo yang belum dikonfirmasi tidak pernah menjadi nol, perkiraan tidak menghitung uang yang sama dua kali, satu dokumen tidak terpakai oleh dua mutasi, nominal yang sama saja tidak memasangkan,
 * berkas yang diimpor ulang tidak menggandakan, dan bacaan Accurate yang gagal tidak menghapus salinan lama. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Pool } from "pg";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_kas_${randomUUID().slice(0, 8)}`, ASAL = "http://accurate.uji";
const TABEL = ["user", "user_group", "group_permission", "branch", "item", "customer", "kontrol_audit_log", "sync_state", "app_setting", "accurate_oauth_session", "accurate_employee", "omzet_barang_hari", "omzet_hari_status", "sales_invoice",
    "kalender_kerja", "kasir_pelunasan", "kasir_pelunasan_faktur", "kasir_pelunasan_baca", "kasir_setoran", "kasir_kasus", "kasir_kasus_event", "giro_event", "ao_control_daily", "kasus", "kasus_bantuan", "kasus_petugas"];
type Obj = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- jawaban rute dibaca longgar di uji
type J = { kode: number; error?: string } & Record<string, any>;
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/kas/route.ts"), cermin: typeof import("./cermin.ts"), ramal: typeof import("./ramal.ts"), jadwal: typeof import("./jadwal.ts");
let sesi: { id: string; name: string } | null = null, gagalAccurate = false;
const fetchAsli = globalThis.fetch, daftar = new Map<string, Obj[]>(), creds = { accessToken: "t", sessionHost: ASAL, sessionId: "s" } as never;
let pengajuan: Obj[] = [];
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const hari = (n: number) => { const d = new Date(`${HARI}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dmy = (t: string) => t.split("-").reverse().join("/");
const sebagai = (id: string) => { sesi = { id, name: id.toUpperCase() }; };
const bungkus = async (r: Response): Promise<J> => ({ ...await r.json(), kode: r.status });
const get = async (id: string, kueri: string) => { sebagai(id); return bungkus(await rute.GET(new Request(`http://app.test/api/kas?${kueri}`))); };
const post = async (id: string, aksi: string, b: object = {}) => { sebagai(id); return bungkus(await rute.POST(new Request("http://app.test/api/kas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ aksi, ...b }) }))); };
const ok = async (p: Promise<J>) => { const r = await p; assert.equal(r.kode, 200, r.error); return r; };
const tolak = async (p: Promise<J>, kode: number, pesan: RegExp) => { const r = await p; assert.equal(r.kode, kode, JSON.stringify(r).slice(0, 300)); assert.match(r.error ?? "", pesan); };
const [KAS, BCA, DUA, CEK] = ["110101", "110106", "110107", "110104"];
let faktur = 1000;
const jual = async (pelanggan: string, t: string, nilai: number, sisa: number, jangka = 30) => { const id = ++faktur; await q(`INSERT INTO sales_invoice (id, number, trans_date, due_date, customer_no, customer_name, total_amount, outstanding, cabang_faktur, synced_at) VALUES ($1, $7, $2, $3, $4, $8, $5, $6, 'DIVISI A', now())`, [id, dmy(t), dmy(new Date(Date.parse(t) + jangka * 86_400_000).toISOString().slice(0, 10)), pelanggan, nilai, sisa, `INV-${id}`, `TOKO ${pelanggan}`]); return id; };
let lunas = 5000;
const terima = async (t: string, nilai: number, isi: [number, number][], akun = BCA, metode = "BANK_TRANSFER", cek: string | null = null, cair: string | null = null) => {
    const id = ++lunas;
    await q(`INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, metode, cheque_amount, cheque_no, cheque_date, dibaca_pada) VALUES ('db', $1, $2, $3, $4, $5, $6, $7, now())`, [id, `${akun}.${id}`, t, metode, nilai, cek, cair]);
    for (const [f, v] of isi) await q(`INSERT INTO kasir_pelunasan_faktur (database_id, pelunasan_id, faktur_id, nomor_faktur, invoice_payment) VALUES ('db', $1, $2, $4, $3)`, [id, f, v, `INV-${f}`]);
    return id;
};
const beli = (id: number, t: string, tempo: string, nilai: number, sisa: number, pemasok = "PT PEMASOK KENARI") => ({ id, number: `LPB/${id}`, statusName: sisa > 0 ? "Belum Lunas" : "Lunas", totalAmount: nilai, primeOwing: sisa, transDate: dmy(t), dueDate: dmy(tempo), vendor: { name: pemasok, vendorNo: "V" }, description: "" });
const saldo = (akun: string, tanggal: string, n: number, danaKhusus = 0, id = randomUUID()) => ({ id, akun, tanggal, saldo: n, danaKhusus, catatan: "" });
const arus = async (n = 30) => ok(get("lihat", `bagian=arus&hari=${n}`));

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
        for (const { k } of (await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t])).rows) await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const w = new URL(PG_URL); w.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: w.toString(), max: 3 });
    const baca = (n: string) => readFile(new URL(`../../db/migrations/${n}.sql`, import.meta.url), "utf8"), ddl = await baca("0080_kas_bank");
    for (const n of ["0062_pusat_barang", "0069_stok_order", "0075_gudang", "0077_pembelian"]) await pool.query(await baca(n));
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "kas dan bank")!;
    assert.equal((await pool.query(m.sudahAda)).rowCount, 0, "belum ada");
    await pool.query(ddl); await pool.query(ddl); // idempoten
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1);
    const rapi = (s: string) => s.slice(s.indexOf("SET lock_timeout")).replace(/\s+/g, " ").trim();
    assert.equal(rapi(m.sql), rapi(ddl), "entri migrate-pg sama dengan berkas 0080");
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'DIVISI A', false, false), (2, 'DIVISI B', false, false)`);
    for (const [id, ...izin] of [["lihat", "kas.lihat"], ["catat", "kas.catat"], ["dua", "kas.catat"], ["kepala", "kas.lihat", "kas.atur"], ["luar", "gudang.lihat"]]) {
        await q(`INSERT INTO "user" (id, name, email, role) VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff')`, [id]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [id]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [id, k]);
    }
    await q(`INSERT INTO customer (id, "customerNo", name, suspended) VALUES (1, 'C-BBB002-DA', 'TOKO BERES', false)`);
    // Toko A selalu membayar pada umur 40 hari (10 hari lewat jatuh tempo): enam faktur yang sudah dibayar, satu tagihan berumur 30 hari, satu berumur 100 hari yang lebih tua dari semua kebiasaannya.
    for (let i = 0; i < 6; i++) { const f = await jual("C-AAA001-DA", hari(-50 - i), 1_000_000, 0); await terima(hari(-10 - i), 1_000_000, [[f, 1_000_000]]); }
    await jual("C-AAA001-DA", hari(-30), 3_000_000, 3_000_000);
    await jual("C-AAA001-DA", hari(-100), 500_000, 500_000);
    Object.assign(process.env, { DATABASE_URL: w.toString(), NODE_ENV: "development", ACCURATE_SYNC_USER_ID: "uji-kas", ACCURATE_TOKEN_ENCRYPTION_KEY: "kunci-uji-kas", CRON_SECRET: "rahasia-uji" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, role: "staff", email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    globalThis.fetch = (async (alamat: string | URL, init?: RequestInit) => {
        const u = new URL(String(alamat)), balas = (x: object, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json" } });
        if (u.pathname === "/payments/kas/pengajuan") { assert.equal(new Headers(init?.headers).get("X-Cron-Secret"), "rahasia-uji"); return balas({ ok: true, pengajuan }); }
        assert.equal(u.origin, ASAL, "uji tidak boleh keluar");
        assert.equal((init?.method ?? "GET").toUpperCase(), "GET", "Accurate hanya dibaca");
        if (gagalAccurate) return balas({ s: false, d: ["Data tidak bisa dibaca"] });
        const d = daftar.get(u.pathname.split("/api/")[1].split("/")[0]) ?? [];
        return balas({ s: true, d, sp: { pageCount: 1, rowCount: d.length } });
    }) as typeof fetch;
    process.chdir(mkdtempSync(path.join(os.tmpdir(), "uji-kas-")));
    [rute, cermin, ramal, jadwal] = [await import("../../app/api/kas/route.ts"), await import("./cermin.ts"), await import("./ramal.ts"), await import("./jadwal.ts")];
    daftar.set("glaccount", [{ id: 1, no: KAS, name: "Kas Besar", balance: 900_000 }, { id: 2, no: BCA, name: "Bank Contoh 1234567", balance: 77_000_000 }, { id: 3, no: DUA, name: "Bank Contoh 7654321", balance: -5 }, { id: 4, no: CEK, name: "Cek dan BG", balance: 9_000_000 }, { id: 5, no: "110199", name: "Bank Lama 1111111", balance: 1, suspended: true }]);
    daftar.set("purchase-invoice", [beli(1, hari(-40), hari(-10), 4_000_000, 4_000_000), beli(2, hari(-20), hari(10), 6_000_000, 6_000_000, "PT PEMASOK B"), beli(3, hari(-300), hari(-200), 9_000_000, 9_000_000), beli(4, hari(-30), hari(0), 2_000_000, 0), beli(5, hari(-15), hari(15), 1_500_000, 1_500_000)]);
    daftar.set("purchase-payment", [{ id: 71, number: "110106.71", transDate: dmy(hari(-1)), totalPayment: 2_000_000, bank: { no: BCA }, vendor: { name: "PT PEMASOK KENARI" } }]);
    pengajuan = [{ id: "a", nomor: "LPB/2", jenis: "LPB", principal: "PEMASOK B", tanggal: hari(5), nilai: 5_500_000, ditransfer: false, sppd: "001/X", bayar_nomor: "" }, { id: "b", nomor: "CBD/1", jenis: "CBD", principal: "PEMASOK C", tanggal: hari(3), nilai: 700_000, ditransfer: false, sppd: "002/X", bayar_nomor: "" },
        { id: "c", nomor: "LPB/9", jenis: "LPB", principal: "PEMASOK D", tanggal: hari(-60), nilai: 800_000, ditransfer: false, sppd: "003/X", bayar_nomor: "" }, { id: "d", nomor: "LPB/5", jenis: "LPB", principal: "PEMASOK KENARI", tanggal: hari(-1), nilai: 1_500_000, ditransfer: true, sppd: "004/X", bayar_nomor: "" },
        { id: "e", nomor: "LPB/4", jenis: "LPB", principal: "PEMASOK KENARI", tanggal: hari(-1), nilai: 2_000_000, ditransfer: true, sppd: "005/X", bayar_nomor: "110106.71" }];
});
after(async () => { if (!PG_URL) return; globalThis.fetch = fetchAsli; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });

test("salinan: saldo, utang, pembayaran, dan pengajuan terbaca; bacaan gagal tidak menghapus yang lama", { skip }, async () => {
    assert.deepEqual([await cermin.bacaSaldo(creds), await cermin.bacaUtang(creds), await cermin.bacaBayar(creds), await cermin.bacaAjuan()], [4, 5, 1, 5]);
    gagalAccurate = true;
    await assert.rejects(cermin.bacaBayar(creds));
    gagalAccurate = false;
    assert.equal((await q(`SELECT count(*)::int AS n FROM kas_bayar`))[0].n, 1);
    assert.equal(await cermin.simpanUtang([], new Date(Date.now() - 60_000)), 0, "bacaan yang lebih lama tidak menimpa");
    assert.equal((await q(`SELECT count(*)::int AS n FROM kas_utang`))[0].n, 5);
});
test("izin: melihat, mencatat, dan mengatur dipisah", { skip }, async () => {
    await tolak(get("luar", "bagian=hari"), 403, /belum diberi izin Kas/);
    await tolak(post("lihat", "konfirmasi"), 403, /petugas Finance/);
    await tolak(post("kepala", "pasang"), 403, /petugas Finance/);
    await tolak(post("catat", "setelan"), 403, /Kepala Finance/);
    await tolak(post("catat", "constructor"), 400, /tidak dikenal/);
    await tolak(get("lihat", "bagian=apa"), 400, /tidak dikenal/);
});
test("perkiraan: tagihan dibayar menurut kebiasaan tokonya, yang lebih tua dari kebiasaannya disebut", { skip }, async () => {
    const info = await ramal.hitungRamal(hari(-1));
    assert.deepEqual([info.takFaktur, info.takNilai], [1, 500_000]);
    const r = await q(`SELECT hari::text AS hari, lama::float8 AS lama, tepat::float8 AS tepat FROM kas_ramal WHERE siapa = '' AND lama + tepat > 0 ORDER BY hari`), geser = (n: number) => (new Date(`${hari(n)}T00:00:00Z`).getUTCDay() === 0 ? hari(n + 1) : hari(n));
    // Berumur 30 hari dan jatuh tempo hari ini; kebiasaannya umur 40, jadi masuk 10 hari lagi. Keadaan tepat waktu: hari ini.
    assert.deepEqual(r, geser(0) === geser(10) ? [] : [{ hari: geser(0), lama: 0, tepat: 3_000_000 }, { hari: geser(10), lama: 3_000_000, tepat: 0 }]);
    assert.deepEqual((await q(`SELECT DISTINCT siapa FROM kas_ramal WHERE siapa <> ''`)).map((x) => x.siapa), ["C-AAA001"]);
    // Penjualan 90 hari 9,5 juta, hanya yang menjadi uang yang dihitung untuk penjualan berikutnya.
    const [b] = await q(`SELECT sum(baru)::float8 AS v FROM kas_ramal WHERE siapa = ''`);
    assert.ok(b.v > 0);
    assert.equal(await ramal.hitungKebiasaan(hari(-1)), 1);
    assert.deepEqual((await q(`SELECT umur, lewat, faktur FROM kas_kebiasaan`))[0], { umur: 40, lewat: 10, faktur: 6 });
});
test("saldo: hanya yang dikonfirmasi, dan yang belum dikonfirmasi tidak dianggap nol", { skip }, async () => {
    let h = await ok(get("lihat", "bagian=hari"));
    assert.deepEqual([h.tersedia, h.belum.length, h.akun.length], [null, 3, 4]);
    assert.equal(h.akun.find((a: { akun: string }) => a.akun === CEK).jenis, "tidak");
    assert.equal((await arus()).skenario[1].kurang, null, "tanpa saldo tidak ada peringatan kurang");
    await tolak(post("catat", "konfirmasi", saldo(CEK, HARI, 1)), 409, /tidak dihitung/);
    await tolak(post("catat", "konfirmasi", saldo(BCA, hari(1), 1)), 400, /Tanggalnya/);
    await tolak(post("catat", "konfirmasi", saldo(BCA, HARI, 100, 200)), 400, /Dana khusus/);
    await ok(post("catat", "konfirmasi", saldo(KAS, HARI, 1_000_000)));
    await ok(post("catat", "konfirmasi", saldo(DUA, hari(-1), 0)));
    // Dikonfirmasi dua hari lalu: pembayaran kemarin 2 juta yang sudah dibukukan ikut dipotong.
    const s = saldo(BCA, hari(-2), 10_000_000, 1_000_000);
    await ok(post("catat", "konfirmasi", s)); assert.equal((await ok(post("catat", "konfirmasi", s))).ulang, true);
    h = await ok(get("lihat", "bagian=hari"));
    const b = h.akun.find((a: { akun: string }) => a.akun === BCA);
    assert.deepEqual([b.keluar, b.kini, b.buku, h.tersedia], [2_000_000, 8_000_000, 77_000_000, 8_000_000]);
    // Konfirmasi baru untuk tanggal yang sama menggantikan yang lama, dan yang lama tetap tersimpan.
    await ok(post("dua", "konfirmasi", saldo(BCA, hari(-2), 12_000_000, 1_000_000)));
    const { rows } = await ok(get("lihat", `bagian=riwayat&akun=${BCA}`));
    assert.deepEqual(rows.map((r: { saldo: number; batalNama: string | null }) => [r.saldo, r.batalNama]), [[12_000_000, null], [10_000_000, "DUA"]]);
    assert.equal((await ok(get("lihat", "bagian=hari"))).tersedia, 10_000_000);
    const p = Object.fromEntries(h.posisi.map((x: { kunci: string; nilai: number | null }) => [x.kunci, x.nilai]));
    assert.deepEqual([p.bank, p.tunai, p.khusus, p.piutang, p.terjadwal, p.transfer, p.setoran], [8_000_000, 1_000_000, 1_000_000, 3_500_000, 6_200_000, 1_500_000, null]);
});
test("arus kas: utang memakai tanggal pengajuan, tidak ada yang dihitung dua kali", { skip }, async () => {
    const a = await arus(30);
    // Utang 4 juta (lewat, jadi hari ini) + pengajuan 5,5 juta menggantikan faktur 6 juta + CBD 0,7 juta + transfer 1,5 juta yang belum dibukukan menggantikan fakturnya. Utang lama 9 juta dan pengajuan lama tidak ikut.
    assert.equal(a.rincian.utang, 4_000_000 + 5_500_000 + 700_000 + 1_500_000);
    assert.deepEqual([a.utangLama, a.rincian.rencana, a.adaRencana, a.saldo], [{ n: 1, nilai: 9_000_000 }, 0, false, 10_000_000]);
    assert.equal(a.rows.length, 30);
    const u = a.skenario[1], akhir = a.rows[29].saldo.utama;
    assert.ok(Math.abs(u.akhir - akhir) < 1 && Math.abs(10_000_000 + u.masuk - u.keluar - akhir) < 1, "saldo akhir = awal + masuk - keluar");
    assert.ok(u.kurang && u.kurang.nilai > 0, "kurang karena 11,7 juta keluar sebelum uang masuk");
    assert.ok(a.sebab.length > 0 && a.langkah.length > 0);
    for (const [n, jumlah] of [[1, 1], [7, 7], [91, 13]] as const) assert.equal((await arus(n)).rows.length, jumlah);
    assert.ok([12, 13].includes((await arus(365)).rows.length));
});
test("SuPer AI: angkanya sama dengan layar, dan tanpa saldo tidak menyatakan cukup atau kurang", { skip }, async () => {
    const { KERJA } = await import("../super-ai/keahlian.ts"), izin = new Set(["kas.lihat"]);
    const tanya = () => KERJA.kas({ akun: { id: "u", nama: "U", peran: "Finance", role: "staff", izin }, tanya: "apakah kas cukup", nomor: [], halaman: "/kas-bank", kueri: new URLSearchParams(), kini: new Date() });
    const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`, u = (await arus(30)).skenario[1], h = await tanya();
    assert.equal(h.kalimat[0], `Uang yang bisa dipakai ${rp(10_000_000)}, menurut saldo yang sudah dikonfirmasi.`);
    assert.ok(h.kalimat[1].startsWith(`Kas diperkirakan kurang ${rp(u.kurang.nilai)}`), h.kalimat[1]); assert.ok(h.kalimat[2].includes(rp(u.masuk)) && h.kalimat[2].includes(rp(u.keluar)));
    assert.equal(h.fakta, undefined, "tidak ada yang dikirim ke AI"); assert.deepEqual(h.izin, ["kas.lihat"]); assert.ok(h.peringatan.some((x: string) => /pengeluaran rutin/.test(x)));
    const { rows: [k] } = { rows: await q(`UPDATE kas_konfirmasi SET batal_nama = 'UJI', batal_pada = now() WHERE akun = $1 AND batal_pada IS NULL RETURNING id`, [KAS]) }, t = await tanya();
    await q(`UPDATE kas_konfirmasi SET batal_nama = NULL, batal_pada = NULL WHERE id = $1`, [k.id]);
    assert.match(t.kalimat[0], /belum bisa dijawab/); assert.ok(!t.kalimat.some((x: string) => /diperkirakan (kurang|cukup)/.test(x))); assert.ok(t.peringatan.some((x: string) => /belum dikonfirmasi/.test(x)));
});
test("pengeluaran rutin: masuk ke perkiraan, dan dua orang tidak saling menimpa", { skip }, async () => {
    const id = randomUUID(), isi = { id, masuk: false, jenis: "gaji", keterangan: "Gaji bulanan", akun: BCA, nominal: 2_000_000, mulai: hari(2), ulang: "bulanan", sampai: null, aktif: true };
    await ok(post("catat", "rencana", isi)); assert.equal((await ok(post("catat", "rencana", isi))).ulang, true);
    const { rencana: [r] } = await ok(get("lihat", "bagian=atur"));
    await tolak(post("dua", "rencana", { ...isi, nominal: 1, versi: "2020-01-01T00:00:00.000Z" }), 409, /diubah orang lain/);
    await tolak(post("catat", "rencana", { ...isi, nominal: 0, versi: r.versi }), 400, /nominal/);
    await tolak(post("catat", "rencana", { ...isi, sampai: hari(1), versi: r.versi }), 400, /tanggalnya/);
    for (const akun of ["", CEK, "999999"]) await tolak(post("catat", "rencana", { ...isi, akun, versi: r.versi }), 400, /Pilih rekening/);
    const a = await arus(30);
    assert.deepEqual([a.rincian.rencana, a.adaRencana], [2_000_000, true]);
    await ok(post("catat", "rencana", { ...isi, aktif: false, versi: r.versi }));
    assert.equal((await arus(30)).rincian.rencana, 0);
});
test("pengeluaran rutin yang sudah lewat dihitung sejak rekeningnya sendiri dikonfirmasi", { skip }, async () => {
    const lama = saldo(KAS, hari(-25), 1_000_000), gaji = { id: randomUUID(), masuk: false, jenis: "gaji", keterangan: "Gaji lewat", akun: BCA, nominal: 500_000, mulai: hari(-20), ulang: "sekali", sampai: null, aktif: true };
    await q(`UPDATE kas_konfirmasi SET tanggal = $1 WHERE akun = $2 AND batal_pada IS NULL`, [lama.tanggal, KAS]);
    await ok(post("catat", "rencana", gaji));
    assert.equal((await arus(30)).rincian.rencana, 0, "sudah terpotong di saldo bank yang dikonfirmasi dua hari lalu");
    const versi = async () => (await ok(get("lihat", "bagian=atur"))).rencana.find((r: { id: string }) => r.id === gaji.id).versi;
    await ok(post("catat", "rencana", { ...gaji, akun: KAS, versi: await versi() }));
    assert.equal((await arus(30)).rincian.rencana, 500_000, "kas fisik terakhir dihitung sebelum gaji itu dibayar");
    assert.ok((await ok(get("lihat", "bagian=hari"))).tugas.some((t: { kunci: string }) => t.kunci === "beda"), "tanggal konfirmasi yang berbeda diberitahukan");
    await ok(post("catat", "rencana", { ...gaji, akun: KAS, aktif: false, versi: await versi() }));
    await q(`UPDATE kas_konfirmasi SET tanggal = $1 WHERE akun = $2 AND batal_pada IS NULL`, [HARI, KAS]);
});
test("bayar di muka: LPB yang sudah dibayar lewat CBD tidak dihitung dan tidak disuruh dibayar lagi", { skip }, async () => {
    const awal = await arus(30), semula = pengajuan, faktur = daftar.get("purchase-invoice")!, bayar = daftar.get("purchase-payment")!;
    daftar.set("purchase-invoice", [...faktur, beli(6, hari(-5), hari(2), 3_000_000, 3_000_000), beli(7, hari(-200), hari(-150), 4_000_000, 4_000_000), beli(8, hari(-40), hari(-5), 1_000_000, 0)]);
    // LPB/6 dan LPB/7 dibayar di muka; CBD-nya ditransfer kemarin, belum dibukukan. LPB/8 ditutup sinkron lunas tanpa nomor pembayaran.
    const umum = { jenis: "LPB", principal: "PEMASOK KENARI", sppd: "", bayar_nomor: "", dibukukan: false, muka: false };
    pengajuan = [...semula, { ...umum, id: "m6", nomor: "LPB/6", tanggal: HARI, nilai: 3_000_000, ditransfer: true, muka: true }, { ...umum, id: "m7", nomor: "LPB/7", tanggal: HARI, nilai: 4_000_000, ditransfer: true, muka: true },
        { ...umum, id: "k6", nomor: "CBD/6", jenis: "CBD", tanggal: hari(-1), nilai: 3_000_000, ditransfer: true }, { ...umum, id: "l8", nomor: "LPB/8", tanggal: hari(-1), nilai: 1_000_000, ditransfer: true, dibukukan: true }];
    // Dibayar dan dibukukan hari ini: utangnya sudah hilang, uangnya tetap keluar hari ini.
    daftar.set("purchase-payment", [...bayar, { id: 72, number: `${BCA}.72`, transDate: dmy(HARI), totalPayment: 250_000, vendor: { name: "PT PEMASOK KENARI" } }, { id: 73, number: `${CEK}.73`, transDate: dmy(HARI), totalPayment: 90_000, bank: { no: CEK }, vendor: { name: "PT PEMASOK KENARI" } }]);
    await cermin.bacaUtang(creds); await cermin.bacaBayar(creds); await cermin.bacaAjuan();
    const a = await arus(30), b = await ok(get("lihat", "bagian=bayar")), h = await ok(get("lihat", "bagian=hari")), p = Object.fromEntries(h.posisi.map((x: { kunci: string; nilai: number | null }) => [x.kunci, x.nilai]));
    assert.equal(a.rincian.utang - awal.rincian.utang, 3_000_000 + 250_000, "CBD sekali, dan pembayaran hari ini; bukan LPB-nya, bukan akun yang tidak dihitung");
    assert.deepEqual(a.utangLama, awal.utangLama); assert.ok(!b.rows.some((r: { nomor: string }) => ["LPB/6", "LPB/7", "LPB/8"].includes(r.nomor)));
    assert.deepEqual([b.lama[0].nilai, b.ajuan.map((x: { id: string }) => x.id).sort()], [9_000_000, ["c", "d", "k6"]]);
    assert.deepEqual([p.transfer, p.terjadwal, p.giro], [1_500_000 + 3_000_000, 6_200_000, null], "tanpa sambungan Accurate, giro belum diketahui, bukan nol");
    const { temuan: [t] } = await ok(get("lihat", "bagian=telusur&cari=LPB/6")); assert.match(t.ujung, /dibayar di muka lewat CBD/); assert.equal(t.langkah.length, 1);
    pengajuan = semula; daftar.set("purchase-invoice", faktur); daftar.set("purchase-payment", bayar);
    await cermin.bacaUtang(creds); await cermin.bacaBayar(creds); await cermin.bacaAjuan();
    assert.equal((await arus(30)).rincian.utang, awal.rincian.utang);
});
test("bayar di muka yang dibukukan belakangan: uangnya hanya terpotong pada tanggal transfernya", { skip }, async () => {
    const semula = pengajuan, bayar = daftar.get("purchase-payment")!, faktur = daftar.get("purchase-invoice")!, konf = (await q(`SELECT id, tanggal::text AS tanggal FROM kas_konfirmasi WHERE akun = $1 AND batal_pada IS NULL`, [BCA]))[0];
    const cbd = (x: object) => ({ id: "cb", nomor: "CBD/8", jenis: "CBD", principal: "PEMASOK KENARI", tanggal: hari(-20), nilai: 3_000_000, ditransfer: true, sppd: "", bayar_nomor: "", dibukukan: false, muka: false, ...x });
    const pakai = async (a: object[], b: object[] = [], f: object[] = []) => { pengajuan = [...semula, ...a] as typeof pengajuan; daftar.set("purchase-payment", [...bayar, ...b]); daftar.set("purchase-invoice", [...faktur, ...f]); await cermin.bacaUtang(creds); await cermin.bacaBayar(creds); await cermin.bacaAjuan(); };
    const pp = (tanggal: string) => ({ id: 88, number: `${BCA}.88`, transDate: dmy(tanggal), totalPayment: 3_000_000, bank: { no: BCA }, vendor: { name: "PT PEMASOK KENARI" } });
    const uang = async () => { const a = await arus(30), h = await ok(get("lihat", "bagian=hari")); return [a.saldo, a.rincian.utang, h.akun.find((x: { akun: string }) => x.akun === BCA).kini]; };
    const awal = await uang(), buku = cbd({ bayar_nomor: `${BCA}.88`, dibukukan: true });
    await pakai([cbd({})]); assert.deepEqual(await uang(), awal, "sudah terpotong di saldo yang dikonfirmasi");
    // Dibukukan bertanggal hari ini, lalu sesudah konfirmasi tetapi sebelum hari ini, lalu dengan saldo yang dikonfirmasi hari ini.
    for (const t of [HARI, hari(-1)]) { await pakai([buku], [pp(t)]); assert.deepEqual(await uang(), awal, t); }
    await pakai([]); await q(`UPDATE kas_konfirmasi SET tanggal = $1 WHERE id = $2`, [HARI, konf.id]);
    const ini = await uang(); await pakai([buku], [pp(HARI)]); assert.deepEqual(await uang(), ini, "tidak ditambahkan kembali ke saldo hari ini");
    await q(`UPDATE kas_konfirmasi SET tanggal = $1 WHERE id = $2`, [konf.tanggal, konf.id]);
    // Ditransfer sesudah konfirmasi: terpotong sekali, sebelum maupun sesudah dibukukan, juga selama nomornya sudah ada tetapi pembayarannya belum terbaca.
    const baru = { tanggal: hari(-1) }, tersedia = ([saldo, utang]: number[]) => saldo - utang;
    for (const [a, b] of [[cbd(baru), []], [{ ...buku, ...baru }, []], [{ ...buku, ...baru }, [pp(HARI)]]] as const) { await pakai([a], [...b]); assert.equal(tersedia(await uang()), tersedia(awal) - 3_000_000); }
    // LPB 5 juta, CBD 3 juta: sisanya tetap utang. CBD yang belum ditransfer dan sudah tidak dipercaya tidak menutup LPB-nya.
    const muka = (x: object) => cbd({ id: "m9", nomor: "LPB/9X", jenis: "LPB", muka: true, ...x }), lpb = { ...beli(9, hari(-5), hari(4), 5_000_000, 5_000_000), number: "LPB/9X" };
    await pakai([cbd({}), muka({})], [], [lpb]);
    assert.equal((await uang())[1], awal[1] + 2_000_000);
    const r = (await ok(get("lihat", "bagian=bayar"))).rows.find((x: { nomor: string }) => x.nomor === "LPB/9X"); assert.equal(r.nilai, 2_000_000); assert.match(r.alasan.join(), /Sisa sesudah bayar di muka/);
    assert.match((await ok(get("lihat", "bagian=telusur&cari=LPB/9X"))).temuan[0].ujung, /sisanya Rp 2\.000\.000/);
    await pakai([cbd({ ditransfer: false, tanggal: hari(-40) }), muka({ ditransfer: false, tanggal: hari(-40) })], [], [lpb]);
    assert.equal((await uang())[1], awal[1] + 5_000_000);
    await pakai([cbd({ ditransfer: false, tanggal: hari(2) }), muka({ ditransfer: false, tanggal: hari(2) })], [], [lpb]);
    assert.equal((await uang())[1], awal[1] + 3_000_000 + 2_000_000, "CBD yang akan ditransfer dihitung sekali, sisanya utang");
    await pakai([]); assert.deepEqual(await uang(), awal);
});
test("LPB yang baru dibayar terhitung tepat sekali pada tiap tahap pembacaan", { skip }, async () => {
    const semula = pengajuan, bayar = daftar.get("purchase-payment")!, faktur = daftar.get("purchase-invoice")!, utang = async () => (await arus(30)).rincian.utang, awal = await utang();
    const lpb = (x: object) => ({ id: "s1", nomor: "LPB/9Y", jenis: "LPB", principal: "PEMASOK KENARI", tanggal: hari(-1), nilai: 3_000_000, ditransfer: true, sppd: "", bayar_nomor: "", dibukukan: false, muka: false, ...x });
    const terbuka = [...faktur, { ...beli(10, hari(-5), hari(4), 3_000_000, 3_000_000), number: "LPB/9Y" }], pp = [...bayar, { id: 89, number: `${BCA}.89`, transDate: dmy(hari(-1)), totalPayment: 3_000_000, bank: { no: BCA }, vendor: { name: "PT PEMASOK KENARI" } }];
    const bersih = async () => { const a = await arus(30); return a.rincian.utang - a.saldo; }, dasar = await bersih();
    daftar.set("purchase-invoice", terbuka); await cermin.bacaUtang(creds); assert.equal(await utang(), awal + 3_000_000, "belum ditransfer: utang biasa");
    pengajuan = [...semula, lpb({})] as typeof pengajuan; await cermin.bacaAjuan(); assert.equal(await bersih(), dasar + 3_000_000, "ditransfer, belum dibukukan");
    pengajuan = [...semula, lpb({ bayar_nomor: `${BCA}.89`, dibukukan: true })] as typeof pengajuan; await cermin.bacaAjuan(); assert.equal(await bersih(), dasar + 3_000_000, "nomornya sudah ada, pembayarannya belum terbaca");
    daftar.set("purchase-payment", pp); await cermin.bacaBayar(creds); assert.equal(await bersih(), dasar + 3_000_000, "pembayarannya terbaca, salinan fakturnya belum");
    daftar.set("purchase-invoice", [...faktur, { ...beli(10, hari(-5), hari(4), 3_000_000, 0), number: "LPB/9Y" }]); await cermin.bacaUtang(creds); assert.equal(await bersih(), dasar + 3_000_000, "semuanya terbaca");
    // Ditransfer 40 hari lalu tetapi masih terbuka di Accurate: kembali tampil sebagai utang, tidak di dua tempat.
    pengajuan = [...semula, lpb({ tanggal: hari(-40) })] as typeof pengajuan; daftar.set("purchase-payment", bayar); daftar.set("purchase-invoice", terbuka); await cermin.bacaUtang(creds); await cermin.bacaBayar(creds); await cermin.bacaAjuan();
    assert.equal(await bersih(), dasar + 3_000_000);
    assert.match((await ok(get("lihat", "bagian=bayar"))).rows.find((x: { nomor: string }) => x.nomor === "LPB/9Y").alasan.join(), /Tercatat sudah ditransfer .*periksa sebelum dibayar lagi/);
    pengajuan = semula; daftar.set("purchase-invoice", faktur); await cermin.bacaUtang(creds); await cermin.bacaAjuan(); assert.equal(await bersih(), dasar);
});
test("langkah: yang sudah lewat jatuh tempo tidak disebut bisa dimundurkan", { skip }, async () => {
    const a = await arus(30), b = await ok(get("lihat", "bagian=bayar"));
    assert.ok(b.rows.some((r: { tingkat: number; usul: string; semula: string }) => r.tingkat === 3 && r.usul > r.semula), "contohnya ada");
    const mundur = a.langkah.find((x: { teks: string }) => x.teks.startsWith("Mundurkan")), bisa = b.rows.filter((r: { tingkat: number; usul: string; semula: string; takCukup: boolean }) => r.tingkat === 4 && r.usul > r.semula && !r.takCukup).reduce((n: number, r: { nilai: number }) => n + r.nilai, 0);
    assert.equal(mundur?.nilai ?? 0, bisa);
});
test("urutan bayar: usulan digeser hanya bila kas belum cukup, yang lama dipisah", { skip }, async () => {
    const faktur = daftar.get("purchase-invoice")!;
    daftar.set("purchase-invoice", [...faktur, { ...beli(11, hari(-20), hari(-20), 0, -700_000), number: "PRT.1" }, { ...beli(12, hari(-9), hari(-9), 0, -50_000), number: "PRT.2" }, { ...beli(13, hari(-500), hari(-500), -10_000, -10_000), number: "RBL.1" }]); await cermin.bacaUtang(creds);
    const b = await ok(get("lihat", "bagian=bayar"));
    assert.deepEqual(b.retur, [{ pemasok: "PT PEMASOK KENARI", n: 3, nilai: 760_000, tertua: hari(-500) }]);
    daftar.set("purchase-invoice", faktur); await cermin.bacaUtang(creds);
    assert.deepEqual([b.bisa, b.rows.map((r: { nomor: string }) => r.nomor).sort()], [true, ["LPB/1", "LPB/2"]]);
    const dua = b.rows.find((r: { nomor: string }) => r.nomor === "LPB/2");
    assert.deepEqual([dua.semula, dua.nilai], [hari(5), 5_500_000]);
    assert.deepEqual([b.lama[0].n, b.lama[0].nilai, b.ajuan.map((x: { id: string }) => x.id).sort()], [1, 9_000_000, ["c", "d"]]);
});
test("coba keadaan: isian aneh dianggap normal, dan keadaan buruk menambah kebutuhan", { skip }, async () => {
    const n = await ok(get("lihat", "bagian=coba")), k = await ok(get("lihat", "bagian=coba&mundur=14&jualTurun=20&biayaNaik=10")), aneh = await ok(get("lihat", "bagian=coba&mundur=abc&jualTurun=-5"));
    assert.deepEqual([n.hasil.akhir, n.tambahan], [n.normal.akhir, 0]);
    assert.ok(k.tambahan >= 0 && k.hasil.akhir < k.normal.akhir);
    assert.equal(aneh.hasil.akhir, aneh.normal.akhir);
});
test("setelan: hanya versi terbaru yang bisa disimpan", { skip }, async () => {
    const { setelan } = await ok(get("kepala", "bagian=atur"));
    await tolak(post("kepala", "setelan", { minimum: -1, akun: {}, versi: setelan.versi }), 400, /saldo minimum/);
    await ok(post("kepala", "setelan", { minimum: 3_000_000, akun: { [CEK]: "tidak" }, versi: setelan.versi }));
    await tolak(post("kepala", "setelan", { minimum: 1, akun: {}, versi: setelan.versi }), 409, /diubah orang lain/);
    assert.equal((await ok(get("lihat", "bagian=hari"))).minimum, 3_000_000);
});

const koran = (isi: [string, string, number, number][], awal: number) => { let s = awal; return [["REKENING KORAN"], ["Tanggal", "Keterangan", "Debit", "Kredit", "Saldo"], ...isi.map(([t, k, d, c]) => { s = s - d + c; return [dmy(t), k, d || "", c || "", s]; })]; };
const mutasi = async (keadaan: string) => (await ok(get("catat", `bagian=mutasi&keadaan=${keadaan}`))).rows as { id: number; ket: string; nilai: number; pasangan: { jenis: string; rujukan: string; cara: string }[]; usulan: { pasang: { jenis: string; rujukan: string; nilai: number }[] } | null }[];
let L1 = 0, L2 = 0;
test("mutasi: yang bernomor atau bernama dipasang sendiri, nominal sama saja hanya usulan", { skip }, async () => {
    const f = await jual("C-CCC003-DA", hari(-20), 750_000, 0), g = await jual("C-DDD004-DA", hari(-20), 640_000, 0);
    L1 = await terima(hari(-3), 750_000, [[f, 750_000]]); L2 = await terima(hari(-3), 640_000, [[g, 640_000]]);
    await q(`UPDATE sales_invoice SET customer_name = 'TOKO KENANGA TERATAI' WHERE id = $1`, [f]); await q(`UPDATE sales_invoice SET customer_name = 'TOKO SINAR BAHAGIA' WHERE id = $1`, [g]);
    const rows = koran([[hari(-3), "TRF DARI KENANGA TERATAI", 0, 750_000], [hari(-3), "TRSF E-BANKING CR", 0, 640_000], [hari(-2), "BIAYA ADM", 15_000, 0], [hari(-1), "TRF KE PEMASOK KENARI SPPD 005/X", 2_000_000, 0], [hari(-1), "PINDAH BUKU", 300_000, 0]], 5_000_000);
    await tolak(post("catat", "periksa_berkas", { akun: CEK, nama: "x", rows }), 400, /rekening banknya/);
    await tolak(post("catat", "periksa_berkas", { akun: BCA, nama: "x", rows: [["a", "b"]] }), 422, /tidak dikenali/);
    const p = await ok(post("catat", "periksa_berkas", { akun: BCA, nama: "koran.xlsx", rows }));
    assert.deepEqual([p.jumlah, p.baru, p.putus, p.saldoAkhir, p.masuk, p.keluar], [5, 5, 0, 4_075_000, 1_390_000, 2_315_000]);
    assert.equal((await q(`SELECT count(*)::int AS n FROM mutasi_berkas`))[0].n, 0, "memeriksa tidak menyimpan");
    const s = await ok(post("catat", "simpan_berkas", { akun: BCA, nama: "koran.xlsx", rows, konfirmasi: true }));
    assert.deepEqual([s.baru, s.terpasang, s.dikonfirmasi], [5, 3, true]);
    await tolak(post("catat", "simpan_berkas", { akun: BCA, nama: "koran.xlsx", rows, konfirmasi: true }), 409, /sudah tersimpan/);
    const pasang = await mutasi("pasang"), usulan = await mutasi("usulan"), asing = await mutasi("asing");
    assert.deepEqual(pasang.map((m) => [m.ket, m.pasangan[0].jenis, m.pasangan[0].cara]).sort(), [["BIAYA ADM", "bank", "otomatis"], ["TRF DARI KENANGA TERATAI", "pelunasan", "otomatis"], ["TRF KE PEMASOK KENARI SPPD 005/X", "pembayaran", "otomatis"]]);
    assert.deepEqual([usulan.map((m) => [m.ket, m.usulan!.pasang[0].rujukan]), asing.map((m) => m.ket)], [[["TRSF E-BANKING CR", String(L2)]], ["PINDAH BUKU"]]);
    const h = await ok(get("lihat", "bagian=hari")), b = h.akun.find((a: { akun: string }) => a.akun === BCA);
    assert.deepEqual([b.konfirmasi.sumber, b.kini, b.konfirmasi.tanggal], ["rekening_koran", 4_075_000, hari(-1)]);
});
test("mutasi: usulan diterima, dilepas, dan tidak dipasang ulang sendiri; satu dokumen tidak dipakai dua kali", { skip }, async () => {
    const [u] = await mutasi("usulan");
    await tolak(post("catat", "pasang", { mutasiId: u.id, pasang: [{ ...u.usulan!.pasang[0], nilai: 100 }] }), 400, /Jumlah pasangannya/);
    await tolak(post("catat", "pasang", { mutasiId: u.id, pasang: [{ jenis: "pelunasan", rujukan: String(L1), nilai: u.nilai }] }), 409, /sudah dipasangkan/);
    await tolak(post("catat", "pasang", { mutasiId: u.id, pasang: [{ jenis: "lain", rujukan: "", nilai: u.nilai }] }), 400, /catatannya/);
    const c = await ok(get("catat", `bagian=calon&id=${u.id}`)); assert.equal(c.rows[0].rujukan, String(L2));
    assert.deepEqual((await ok(get("catat", `bagian=calon&id=${u.id}&cari=tidakada`))).rows, []);
    const dua = await Promise.all([post("catat", "pasang", { mutasiId: u.id, pasang: u.usulan!.pasang }), post("dua", "pasang", { mutasiId: u.id, pasang: u.usulan!.pasang })]);
    assert.deepEqual(dua.map((r) => r.kode).sort(), [200, 409], "hanya satu yang tersimpan");
    const [m] = (await mutasi("pasang")).filter((x) => x.ket.includes("KENANGA"));
    await ok(post("catat", "lepas", { mutasiId: m.id })); await tolak(post("catat", "lepas", { mutasiId: m.id }), 409, /tidak sedang/);
    const { cocokkanOtomatis } = await import("./mutasi-db.ts");
    assert.equal(await cocokkanOtomatis(), 0, "yang dilepas petugas tidak dipasang lagi sendiri");
    assert.equal((await q(`SELECT count(*)::int AS n FROM mutasi_pasangan WHERE batal_pada IS NOT NULL`))[0].n, 1);
});
test("mutasi: pindah antar rekening sendiri memasangkan kedua sisinya, dan melepas satu melepas keduanya", { skip }, async () => {
    const rows = koran([[hari(-1), "PINDAH BUKU MASUK", 0, 300_000]], 0);
    await ok(post("catat", "simpan_berkas", { akun: DUA, nama: "dua.csv", rows }));
    const keluar = (await mutasi("usulan")).find((x) => x.ket === "PINDAH BUKU")!;
    assert.equal(keluar.usulan!.pasang[0].jenis, "antarbank");
    await ok(post("catat", "pasang", { mutasiId: keluar.id, pasang: keluar.usulan!.pasang }));
    assert.equal((await mutasi("pasang")).filter((x) => x.pasangan[0].jenis === "antarbank").length, 2);
    await ok(post("catat", "lepas", { mutasiId: keluar.id }));
    assert.equal((await mutasi("pasang")).filter((x) => x.pasangan[0]?.jenis === "antarbank").length, 0);
});
test("berkas: yang bertumpuk hanya menambah baris baru, dan pembatalan melepas pasangan serta saldonya", { skip }, async () => {
    const rows = koran([[hari(-1), "TRF KE PEMASOK KENARI SPPD 005/X", 2_000_000, 0], [hari(-1), "PINDAH BUKU", 300_000, 0], [HARI, "BUNGA", 0, 1_000]], 6_375_000);
    assert.equal((await ok(post("catat", "simpan_berkas", { akun: BCA, nama: "lanjutan.xlsx", rows }))).baru, 1);
    const { rows: b } = await ok(get("lihat", "bagian=berkas")), pertama = b.find((x: { nama: string }) => x.nama === "koran.xlsx"), lanjutan = b.find((x: { nama: string }) => x.nama === "lanjutan.xlsx");
    await tolak(post("catat", "batal_berkas", { id: pertama.id, alasan: "" }), 400, /alasannya/);
    await tolak(post("catat", "batal_berkas", { id: pertama.id, alasan: "Salah rekening" }), 409, /lanjutan\.xlsx/);
    await ok(post("catat", "batal_berkas", { id: lanjutan.id, alasan: "Salah rekening" })); await ok(post("catat", "batal_berkas", { id: pertama.id, alasan: "Salah rekening" }));
    assert.deepEqual((await q(`SELECT (SELECT count(*)::int FROM mutasi_bank WHERE aktif AND akun = $1) AS baris, (SELECT count(*)::int FROM mutasi_pasangan p JOIN mutasi_bank m ON m.id = p.mutasi_id WHERE p.batal_pada IS NULL AND m.akun = $1) AS pasangan`, [BCA]))[0], { baris: 0, pasangan: 0 });
    assert.equal((await ok(get("lihat", "bagian=hari"))).akun.find((a: { akun: string }) => a.akun === BCA).konfirmasi.sumber, "lihat_bank", "kembali ke konfirmasi sebelumnya");
    // Pencarian pasangan gagal sesudah berkasnya tersimpan: tidak dilaporkan sebagai gagal menyimpan.
    await q(`ALTER TABLE kasir_setoran RENAME TO kasir_setoran_x`);
    const lagi = await ok(post("catat", "simpan_berkas", { akun: BCA, nama: "ulang.xlsx", rows }));
    await q(`ALTER TABLE kasir_setoran_x RENAME TO kasir_setoran`);
    assert.deepEqual([lagi.baru, lagi.terpasang], [3, null], "sesudah dibatalkan bisa diimpor lagi");
    const { cocokkanOtomatis } = await import("./mutasi-db.ts"); assert.ok(await cocokkanOtomatis() > 0);
    // Ekspor bank yang sama tanpa kolom saldo tidak menggandakan mutasinya.
    await tolak(post("catat", "simpan_berkas", { akun: BCA, nama: "tanpa-saldo.xlsx", rows: rows.map((r) => r.slice(0, 4)) }), 409, /sudah tersimpan/);
});
test("penerimaan, modal kerja, dan telusur", { skip }, async () => {
    const t = await ok(get("lihat", "bagian=terima")), a = t.rows[0];
    assert.deepEqual([a.kode, a.sisa, a.faktur, a.kira, a.umur, a.lewat], ["C-AAA001-DA", 3_500_000, 2, hari(10), 40, 500_000]);
    assert.equal((await ok(get("lihat", "bagian=terima&cari=tidak-ada"))).semua, 0);
    const o = await ok(get("lihat", "bagian=toko&kode=C-AAA001-DA"));
    assert.deepEqual([o.faktur.length, o.kebiasaan.umur, o.tagih], [2, 40, []]);
    await q(`INSERT INTO item (id, no, name, branch_id, suspended, quantity) VALUES (1, 'A', 'SABUN CONTOH', 1, false, 10)`);
    await q(`INSERT INTO gudang_lpb (lpb_id, baris_id, nomor, tanggal, pemasok, divisi, gudang, item_no, nama, jumlah, harga, dibaca_pada, berubah_pada) VALUES (1, 1, 'LPB/1', $1, 'PT PEMASOK KENARI', 'DIVISI A', 'GD01', 'A', 'SABUN CONTOH', 10, 5000, now(), now())`, [hari(-40)]);
    assert.ok(await ramal.hitungModal(hari(-1)) > 0);
    const m = await ok(get("lihat", "bagian=modal")), d = m.rows.find((x: { divisi: string }) => x.divisi === "DIVISI A");
    assert.deepEqual([d.persediaan, d.piutang, d.utang], [50_000, 3_500_000, 5_500_000]);
    assert.equal(m.total[0].utang, 11_500_000, "pemasok yang divisinya belum diketahui tetap ikut di jumlah");
    const lama = await ok(get("lihat", "bagian=telusur&cari=inv-1001")), beli4 = await ok(get("lihat", "bagian=telusur&cari=LPB/4"));
    assert.deepEqual([lama.temuan[0].langkah.map((x: { nama: string }) => x.nama), beli4.temuan[0].langkah.map((x: { nama: string }) => x.nama)], [["Faktur penjualan", "Pelunasan"], ["Faktur pembelian", "Pengajuan, sudah ditransfer", "Pembayaran di Accurate", "Keluar dari rekening bank"]]);
    assert.deepEqual((await ok(get("lihat", "bagian=telusur&cari=ab"))).temuan, []);
});
test("jadwal: tanpa sesi Accurate yang lain tetap jalan, sekali sejam, dan perkiraan lama dilengkapi untuk dibandingkan", { skip }, async () => {
    await q(`INSERT INTO kasir_pelunasan_baca (database_id, tanggal, status, sebab, ditolak, mulai_pada, pemicu) VALUES ('db', $1, 'gagal', 'batas_laju', '[]', now() - interval '1 day', 'cron')`, [hari(-9)]);
    assert.deepEqual(await jadwal.putaranKas(Date.now(), async () => { throw new Error("sambungan Accurate putus"); }), ["masuk Accurate"], "yang tidak butuh Accurate tetap jalan, tetapi sesinya disebut gagal");
    // Empat minggu lalu toko uji belum pernah membayar, jadi belum ada yang bisa diperkirakan.
    assert.deepEqual((await q(`SELECT DISTINCT dasar::text AS d FROM kas_ramal ORDER BY 1`)).map((r) => r.d), [hari(-8), hari(-1)]);
    const { rows: [r] } = await pool.query(`SELECT value FROM app_setting WHERE key = 'kas_ramal'`); assert.equal(JSON.parse(r.value).dasar, hari(-1));
    await q(`DELETE FROM kas_ajuan`); assert.deepEqual(await jadwal.putaranKas(), ["masuk Accurate"]);
    assert.equal((await q(`SELECT count(*)::int AS n FROM kas_ajuan`))[0].n, 0, "belum sejam, belum dibaca lagi");
    const a = await arus(7); assert.ok(a.ketepatan.length >= 1 && a.ketepatan.every((k: { nyata: number }) => k.nyata > 0));
    const j = await ok(get("lihat", "jumlah=1")); assert.ok(j.jumlah > 0);
    const h = await ok(get("lihat", "bagian=hari")); assert.equal(h.tugas.find((t: { kunci: string }) => t.kunci === "pelunasan").jumlah, 1);
});
