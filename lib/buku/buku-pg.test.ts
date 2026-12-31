/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) Tutup Buku. SKEMA SEKALI-PAKAI (LIKE public.* + 0062, 0069, 0075, 0077, 0080, 0083; DROP di akhir), route ASLI, sesi Better Auth dan Accurate dipalsukan.
 * Yang dijaga: bacaan pertama bukan perubahan, perubahan di bulan yang sudah ditutup selalu tercatat, penjelasan selisih gugur begitu angkanya berubah, syarat dari data tidak bisa dinyatakan beres oleh orang,
 * yang disahkan sama dengan yang diajukan, dan rancangan jurnal hanya dianggap dibukukan bila akun dan nilainya di Accurate sama. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Pool } from "pg";
import { akhirBulan, bulanGeser } from "./aturan.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_buku_${randomUUID().slice(0, 8)}`, ASAL = "http://accurate.uji";
const TABEL = ["user", "user_group", "group_permission", "branch", "item", "customer", "kontrol_audit_log", "sync_state", "app_setting", "accurate_oauth_session", "sales_invoice", "kasir_pelunasan", "kasir_pelunasan_faktur", "kasir_pelunasan_baca", "idempotency_log", "invoice_outbox", "accurate_write_attempt", "tutup_hari_event", "kalender_kerja", "kasus", "kasus_bantuan", "kasus_petugas", "omzet_barang_hari", "omzet_hari_status", "ao_control_daily"];
type Obj = Record<string, unknown>;
type J = { kode: number; error?: string } & Record<string, ReturnType<JSON["parse"]>>;
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/tutup-buku/route.ts"), cermin: typeof import("./cermin.ts"), isi: typeof import("./isi.ts"), cocok: typeof import("./cocok.ts"), jadwal: typeof import("./jadwal.ts");
let sesi: { id: string; name: string } | null = null, dibuka: string[] = [], pemasokGagal = false;
const fetchAsli = globalThis.fetch, isiAccurate = new Map<string, Obj[]>(), creds = { accessToken: "t", sessionHost: ASAL, sessionId: "s" } as never;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), B = bulanGeser(HARI.slice(0, 7), -1), AKHIR = akhirBulan(B);
const hari = (n: number) => { const d = new Date(`${HARI}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dmy = (t: string) => t.split("-").reverse().join("/"), tgl = (n: number) => `${B}-${String(n).padStart(2, "0")}`, iso = (t: unknown) => { const [d, w] = String(t).split(" "); return `${d.split("/").reverse().join("-")} ${w ?? ""}`; };
const bungkus = async (r: Response): Promise<J> => ({ ...await r.json(), kode: r.status });
const get = async (id: string, kueri: string) => { sesi = { id, name: id.toUpperCase() }; return bungkus(await rute.GET(new Request(`http://app.test/api/tutup-buku?${kueri}`))); };
const post = async (id: string, aksi: string, b: object = {}) => { sesi = { id, name: id.toUpperCase() }; return bungkus(await rute.POST(new Request("http://app.test/api/tutup-buku", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ aksi, ...b }) }))); };
const ok = async (p: Promise<J>) => { const r = await p; assert.equal(r.kode, 200, r.error); return r; };
const tolak = async (p: Promise<J>, kode: number, pesan: RegExp) => { const r = await p; assert.equal(r.kode, kode, JSON.stringify(r).slice(0, 300)); assert.match(r.error ?? "", pesan); };
const id = randomUUID, JV = () => isiAccurate.get("journal-voucher")!;

let nomor = 100;
/** Jurnal menurut Accurate. `diubah` = waktu Accurate (WIB). */
const jurnal = (t: string, transNumber: string, baris: [string, number][], x: Obj = {}) => {
    const n = ++nomor, j = { id: n, number: `JV${n}`, transNumber, transDate: dmy(t), totalAmount: baris.reduce((s, [, v]) => s + Math.max(v, 0), 0), description: `Uji koreksi ${transNumber}`, branch: { name: "Divisi A" }, createDate: `${dmy(t)} 09:00:00`, lastUpdate: `${dmy(t)} 09:00:00`,
        detailJournalVoucher: baris.map(([no, v]) => ({ glAccount: { no, name: no }, amountType: v > 0 ? "DEBIT" : "CREDIT", primeAmount: Math.abs(v) })), ...x };
    isiAccurate.set("journal-voucher", [...(isiAccurate.get("journal-voucher") ?? []), j]); return j;
};
const salin = async (t: string, waktu = new Date()) => cermin.catatJurnal(t, JV().filter((j) => j.transDate === dmy(t)), new Set(), waktu);
const ubahan = async () => (await q(`SELECT nomor, jenis, semula::float8 AS s, menjadi::float8 AS m, tanggal_baru::text AS t FROM jurnal_ubah ORDER BY id`)).map((r: Obj) => Object.values(r));
const masa = async (m = B) => ok(get("lihat", `bagian=masa&masa=${m}`)), syarat = async (k: string) => (await masa()).syarat.find((s: Obj) => s.kunci === k);
const kecualikan = async (k: string, x: Obj = {}) => { const s = await syarat(k); return post("catat", "syarat", { id: id(), bulan: B, syarat: k, hasil: "dikecualikan", sidik: s.keadaan?.sidik, penjelasan: "Belum sempat", risiko: "Angkanya bisa berubah", pic: "PIC", target: hari(5), ...x }); };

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
    const baca = (n: string) => readFile(new URL(`../../db/migrations/${n}.sql`, import.meta.url), "utf8"), ddl = await baca("0083_tutup_buku");
    for (const n of ["0062_pusat_barang", "0069_stok_order", "0075_gudang", "0077_pembelian", "0080_kas_bank"]) await pool.query(await baca(n));
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "tutup buku dan pemeriksaan")!;
    assert.equal((await pool.query(m.sudahAda)).rowCount, 0, "belum ada");
    await pool.query(ddl); await pool.query(ddl); // idempoten
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1);
    const rapi = (s: string) => s.slice(s.indexOf("SET lock_timeout")).replace(/\s+/g, " ").trim();
    assert.equal(rapi(m.sql), rapi(ddl), "entri migrate-pg sama dengan berkas 0083");
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'Divisi A', false, false)`);
    for (const [u, ...izin] of [["lihat", "buku.lihat"], ["catat", "buku.catat"], ["sah", "buku.setuju"], ["dua", "buku.catat", "buku.setuju"], ["atur", "buku.atur"], ["luar", "gudang.lihat"]]) {
        await q(`INSERT INTO "user" (id, name, email, role) VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff')`, [u]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [u]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [u, k]);
    }
    Object.assign(process.env, { DATABASE_URL: w.toString(), NODE_ENV: "development", ACCURATE_SYNC_USER_ID: "uji-buku", ACCURATE_TOKEN_ENCRYPTION_KEY: "kunci-uji-buku" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, role: "staff", email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    isiAccurate.set("glaccount", ([["110301", "ACCOUNT_RECEIVABLE", 1000, "Piutang"], ["210101", "ACCOUNT_PAYABLE", 500, "Utang"], ["110401", "INVENTORY", 900, "Persediaan"], ["110106", "CASH_BANK", 300, "BANK UJI"], ["110120", "CASH_BANK", 40, "Perantara"], ["400001", "REVENUE", 700, "Penjualan"], ["600101", "EXPENSE", 60, "Biaya listrik"], ["600102", "EXPENSE", 0, "Biaya lain"], ["110507", "OTHER_CURRENT_ASSET", 250, "Piutang klaim"]] as const).map(([no, accountType, balance, name], n) => ({ id: n, no, name, accountType, balance })));
    isiAccurate.set("vendor", [{ id: 1, name: "PT Pemasok Kenari", balance: 500 }]); isiAccurate.set("journal-voucher", []);
    globalThis.fetch = (async (alamat: string | URL, init?: RequestInit) => {
        const u = new URL(String(alamat)), balas = (x: object) => new Response(JSON.stringify(x), { headers: { "content-type": "application/json" } }), k = u.searchParams;
        assert.equal(u.origin, ASAL, "uji tidak boleh keluar"); assert.equal((init?.method ?? "GET").toUpperCase(), "GET", "Accurate hanya dibaca");
        const [jenis, layanan] = u.pathname.split("/api/")[1].split("/"), semua = isiAccurate.get(jenis) ?? [];
        if (jenis === "vendor" && pemasokGagal) return balas({ s: false, d: ["Tidak bisa dibaca"] });
        if (layanan === "detail.do") { dibuka.push(k.get("id")!); return balas({ s: true, d: semua.find((x) => String(x.id) === k.get("id")) }); }
        const d = semua.filter((x) => (["transDate", "lastUpdate"] as const).every((f) => { const v = k.get(`filter.${f}.val`); return !v || (k.get(`filter.${f}.op`) === "GREATER_THAN" ? iso(x[f]) > iso(v) : x[f] === v); }));
        return balas({ s: true, d, sp: { pageCount: 1, rowCount: d.length } });
    }) as typeof fetch;
    process.chdir(mkdtempSync(path.join(os.tmpdir(), "uji-buku-")));
    [rute, cermin, isi, cocok, jadwal] = [await import("../../app/api/tutup-buku/route.ts"), await import("./cermin.ts"), await import("./isi.ts"), await import("./cocok.ts"), await import("./jadwal.ts")];
});
after(async () => { if (!PG_URL) return; globalThis.fetch = fetchAsli; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });

test("Q560, Q583: bacaan pertama bukan perubahan, hanya jurnal yang akunnya dipilih orang yang dibuka, dan perubahan di bulan tertutup tercatat semua", { skip }, async () => {
    const a = jurnal(tgl(5), "JV.A", [["600101", 60], ["110120", -60]]), b = jurnal(tgl(5), "JV.B", [["600101", 10], ["600102", -10]]), c = jurnal(tgl(5), "INV/A/1", [["110301", 111], ["400001", -111]]), d = jurnal(tgl(6), "JV.D", [["600102", 5], ["600101", -5]]);
    await salin(tgl(5)); await salin(tgl(6)); assert.deepEqual(await ubahan(), []);
    dibuka = []; assert.deepEqual(await isi.lengkapiIsi(creds), { jadi: 3, gagal: 0 }); assert.deepEqual(dibuka.sort(), [a, b, d].map((x) => String(x.id)).sort());
    dibuka = []; await isi.lengkapiIsi(creds); assert.equal(dibuka.length, 0, "yang sudah terbaca tidak dibuka lagi");
    Object.assign(a, { totalAmount: 70, lastUpdate: `${dmy(HARI)} 08:00:00` }); await salin(tgl(5)); assert.deepEqual(await ubahan(), [], "bulan yang masih terbuka tidak dicatat sebagai perubahan");
    assert.equal((await q(`SELECT isi_total FROM jurnal_daftar WHERE id = $1`, [a.id]))[0].isi_total, null, "akunnya harus dibaca ulang");
    await q(`INSERT INTO tutup_buku_event (id, masa, jenis, oleh_id, oleh_nama, pada) VALUES ($1, $2, 'sahkan', 'x', 'X', now() - interval '1 minute')`, [id(), B]);
    Object.assign(a, { totalAmount: 90, lastUpdate: `${dmy(HARI)} 08:30:00` }); isiAccurate.set("journal-voucher", JV().filter((j) => j !== b && j !== c)); const baru = jurnal(tgl(5), "JV.E", [["600101", 7], ["600102", -7]]);
    await salin(tgl(5)); assert.deepEqual(await ubahan(), [["JV.B", "hapus", 10, null, null], ["INV/A/1", "hapus", 111, null, null], ["JV.A", "ubah", 70, 90, null], ["JV.E", "masuk", null, 7, null]]);
    // Dipindah ke bulan lain ditemukan lewat waktu ubahnya, tanpa membaca ulang tanggal lamanya.
    Object.assign(d, { transDate: dmy(HARI), lastUpdate: `${dmy(HARI)} 08:40:00` }); await cermin.salinUbahan(creds); assert.deepEqual((await ubahan()).at(-1), ["JV.D", "pindah", 5, 5, HARI]);
    const jumlah = (await ubahan()).length; await cermin.salinUbahan(creds); await salin(tgl(5)); assert.equal((await ubahan()).length, jumlah, "perubahan yang sama tidak dicatat dua kali");
    const u = await ok(get("lihat", `bagian=ubahan&masa=${B}`)); assert.equal(u.jumlah.n, 5); assert.equal(u.rows.length, 5); assert.equal((await masa()).ubahan.n, 5);
    await tolak(post("catat", "buka", { id: id(), masa: B, alasan: "coba" }), 403, /mengesahkan/); await tolak(post("sah", "buka", { id: id(), masa: B }), 400, /alasan/);
    await ok(post("sah", "buka", { id: id(), masa: B, alasan: "Ada jurnal yang harus dibetulkan" })); assert.equal((await ok(get("lihat", `bagian=ubahan&masa=${B}`))).jumlah.n, 0, "sesudah dibuka lagi yang lama ikut diperiksa ulang");
    isiAccurate.set("journal-voucher", JV().filter((j) => j !== baru)); await salin(tgl(5));
});

test("dokumen bertanggal sesudah hari ini ikut tersalin, dan yang sudah dibetulkan di Accurate hilang dari salinan", { skip }, async () => {
    const x = jurnal(hari(200), "110106.2027.01.00001", [["110106", 50], ["110301", -50]]);
    const jenisnya = async () => (await q(`SELECT jenis FROM jurnal_daftar WHERE id = $1`, [x.id]))[0].jenis; isiAccurate.set("sales-receipt", [{ id: 1, number: x.transNumber, transDate: x.transDate }]); assert.equal(await cermin.salinMendatang(creds, HARI), 1); assert.equal(await jenisnya(), "terima"); isiAccurate.delete("sales-receipt"); await cermin.salinMendatang(creds, HARI); assert.equal(await jenisnya(), "lain", "kas lain bukan pelunasan toko"); assert.equal((await q(`SELECT count(*)::int AS n FROM jurnal_daftar WHERE tanggal > $1`, [HARI]))[0].n, 1);
    isiAccurate.set("journal-voucher", JV().filter((j) => j !== x)); await cermin.salinMendatang(creds, HARI); assert.equal((await q(`SELECT count(*)::int AS n FROM jurnal_daftar WHERE tanggal > $1`, [HARI]))[0].n, 0);
});

test("Q554, Q567: saldo dibanding rinciannya, dan penjelasan gugur bila selisihnya berubah", { skip }, async () => {
    await q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, total_amount, outstanding) VALUES (1, 'INV-1', $1, 'C-A', 'TOKO A', 600, 600), (2, 'INV-2', $1, 'C-B', 'TOKO B', 380, 380)`, [dmy(tgl(3))]);
    await q(`INSERT INTO customer (id, "customerNo", name, balance) VALUES (1, 'C-A', 'TOKO A', 600), (2, 'C-B', 'TOKO B', 350), (3, 'C-C', 'TOKO C', 50)`);
    await q(`INSERT INTO kas_utang (id, nomor, tanggal, jatuh_tempo, pemasok, nilai, sisa, dibaca_pada) VALUES (1, 'LPB/1', $1, $1, 'PT PEMASOK KENARI', 480, 480, now())`, [tgl(4)]);
    await q(`INSERT INTO kas_modal (bulan, divisi, piutang, penjualan, persediaan, pokok, utang, pembelian, dihitung_pada) VALUES ($1, 'DIVISI A', 0, 0, 880, 0, 0, 0, now())`, [B]);
    await assert.doesNotReject(cocok.hitungCocok(AKHIR, [])); assert.equal((await q(`SELECT count(*)::int AS n FROM cocok_buku`))[0].n, 0, "tanpa saldo tidak ada yang dibandingkan");
    await cermin.salinSaldo(creds, AKHIR); assert.equal(await cocok.hitungCocok(AKHIR, null), 2, "utang menunggu saldo pemasok terbaca"); assert.equal(await cocok.hitungCocok(AKHIR, await cermin.bacaPemasok(creds)), 3);
    const c = (await ok(get("lihat", `bagian=cocok&masa=${B}`)));
    assert.deepEqual(c.cocok.jumlah.map((r: Obj) => [r.jenis, r.buku, r.rinci]).sort(), [["persediaan", 900, 880], ["piutang", 1000, 980], ["utang", 500, 480]]);
    assert.deepEqual(c.cocok.beda.map((r: Obj) => [r.jenis, r.kunci, r.selisih]).sort(), [["persediaan", "semua", 20], ["piutang", "C-B", -30], ["piutang", "C-C", 50], ["utang", "PT PEMASOK KENARI", 20]]);
    await q(`INSERT INTO item (id, no, name, quantity, "unitPrice", branch_id) VALUES (801, 'ADA', 'ADA HARGA', 4, 10, 1), (802, 'TANPA', 'TANPA HARGA', 3, 10, 1), (803, 'HABIS', 'HABIS', 0, 10, 1)`); await q(`INSERT INTO gudang_stok (gudang, item_no, jumlah, dibaca_pada) VALUES ('GD02', 'TANPA', 2, now())`);
    await q(`INSERT INTO gudang_lpb (lpb_id, baris_id, nomor, tanggal, pemasok, divisi, gudang, item_no, nama, jumlah, harga, dibaca_pada, berubah_pada) VALUES (1, 1, 'LPB/1', $1, 'P', 'D', 'GD01', 'ADA', 'ADA', 1, 8, now(), now())`, [tgl(4)]);
    assert.deepEqual([(await cocok.sebabBeda(HARI, HARI)).tanpaHarga, (await cocok.sebabBeda(hari(-8), HARI)).tanpaHarga.barang], [{ barang: 1, jual: 50, sejak: tgl(4) }, 0]); await q(`DELETE FROM item WHERE id > 800`); await q(`DELETE FROM gudang_stok`); await q(`DELETE FROM gudang_lpb`);
    assert.deepEqual(c.sebab.mendatang, []); await q(`INSERT INTO jurnal_daftar (id, tanggal, nomor, jenis, divisi, total, ket, dibuat_pada, dibaca_pada) VALUES (901, $1, 'DEPAN.1', 'terima', '', 30, '', $2, now()), (902, $1, 'DEPAN.2', 'terima', '', 9, '', now(), now())`, [hari(300), `${AKHIR}T02:00:00Z`]);
    assert.deepEqual((await ok(get("lihat", `bagian=cocok&masa=${B}`))).sebab.mendatang, [{ jenis: "piutang", n: 1, nilai: 30 }], "yang baru dicatat sesudah hitungannya bukan sebabnya"); await q(`DELETE FROM jurnal_daftar WHERE id IN (901, 902)`);
    assert.deepEqual(c.lain.map((r: Obj) => r.akun), ["110507"], "akun neraca yang belum punya rincian disebut");
    const b = (jenis: string, kunci: string, selisih: number, x: Obj = {}) => ({ id: id(), bulan: B, jenis, kunci, selisih, sebab: "Retur belum dipotongkan", pic: "PIC", target: hari(3), ...x });
    await tolak(post("lihat", "jelaskan", b("piutang", "C-B", -30)), 403, /petugas/); await tolak(post("catat", "jelaskan", b("piutang", "C-B", -31)), 409, /berubah/); await tolak(post("catat", "jelaskan", b("piutang", "C-B", -30, { target: hari(-1) })), 400, /target/);
    const sama = b("piutang", "C-B", -30); await ok(post("catat", "jelaskan", sama)); await ok(post("catat", "jelaskan", sama)); await tolak(post("catat", "jelaskan", { ...sama, sebab: "Lain" }), 409, /./);
    assert.equal((await q(`SELECT count(*)::int AS n FROM cocok_catatan`))[0].n, 1);
    const jelas = async () => (await ok(get("lihat", `bagian=cocok&masa=${B}`))).cocok.beda.find((r: Obj) => r.kunci === "C-B").dijelaskan;
    assert.equal(await jelas(), true); assert.equal((await syarat("piutang")).keadaan.jumlah, 1);
    await q(`UPDATE customer SET balance = 340 WHERE "customerNo" = 'C-B'`); await cocok.hitungCocok(AKHIR, null); assert.equal(await jelas(), false, "selisihnya berubah, penjelasannya tidak berlaku lagi");
    await q(`UPDATE customer SET balance = 380 WHERE "customerNo" = 'C-B'`); await q(`UPDATE customer SET balance = 0 WHERE "customerNo" = 'C-C'`); await q(`UPDATE kas_utang SET sisa = 500`); await cocok.hitungCocok(AKHIR, await cermin.bacaPemasok(creds));
    await ok(post("catat", "jelaskan", b("persediaan", "semua", 20))); assert.deepEqual(await Promise.all(["piutang", "utang", "persediaan"].map(async (k) => (await syarat(k)).hasil)), ["beres", "beres", "beres"]);
});

test("Q566: akun perantara menyisakan yang belum berpasangan", { skip }, async () => {
    const P = "110120", masuk = (n: number, t: string, no: string, nilai: number) => q(`INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, cheque_amount) VALUES ('db', $1, $2, $3, $4)`, [n, `${P}.${no}`, t, nilai]);
    await masuk(1, tgl(2), "1", 40); await masuk(2, tgl(3), "2", 100); await masuk(3, tgl(20), "3", -100);
    const a = (await ok(get("lihat", `bagian=akun&masa=${B}`))), p = a.perantara.find((x: Obj) => x.akun === P);
    // Jurnal JV.A mengeluarkan 60 dari akun ini; pasangan 100 dan -100 saling meniadakan.
    await isi.lengkapiIsi(creds); assert.equal(p.saldo, 40); assert.equal(p.tertua, tgl(2));
    const r = (await ok(get("lihat", `bagian=rinci&akun=${P}&masa=${B}`))); assert.deepEqual(r.perantara.sisa.map((x: Obj) => [x.nomor, x.nilai]), [[`${P}.1`, 40], ["JV.A", -60]]); assert.equal(r.jurnal.length, 1);
    await tolak(get("lihat", `bagian=rinci&akun=999&masa=${B}`), 404, /tidak ada/); await tolak(get("lihat", "bagian=cocok&masa=2026-08"), 400, /tidak bisa/); await tolak(get("luar", "bagian=masa"), 403, /belum diberi izin/);
});

test("Q562-Q565: jurnal diperiksa per isinya, rancangan disetujui lalu dicocokkan dengan jurnal di Accurate", { skip }, async () => {
    const j = (await ok(get("lihat", `bagian=jurnal&masa=${B}`))).jurnal.find((x: Obj) => x.nomor === "JV.A"); assert.deepEqual(j.baris.map((x: Obj) => [x.akun, x.nilai]), [["600101", 60], ["110120", -60]]);
    await tolak(post("catat", "periksa", { id: id(), jurnalId: j.id, sidik: j.sidik, hasil: "salah" }), 400, /salah/); await tolak(post("catat", "periksa", { id: id(), jurnalId: j.id, sidik: "lama", hasil: "sesuai" }), 409, /diubah/);
    await ok(post("catat", "periksa", { id: id(), jurnalId: j.id, sidik: j.sidik, hasil: "sesuai" })); assert.equal((await syarat("jurnal")).hasil, "beres");
    const isian = (x: Obj = {}) => ({ id: id(), tanggal: tgl(28), divisi: "Divisi A", keterangan: "Betulkan akun biaya", alasan: "Salah akun", baris: [{ akun: "600102", nilai: 25 }, { akun: "600101", nilai: -25 }], ...x });
    await tolak(post("catat", "rancang", isian({ baris: [{ akun: "600102", nilai: 25 }, { akun: "600101", nilai: -24 }] })), 400, /belum sama/); await tolak(post("catat", "rancang", isian({ baris: [{ akun: "1", nilai: 25 }, { akun: "600101", nilai: -25 }] })), 400, /Pilih akun/); await tolak(post("catat", "rancang", isian({ divisi: "TIDAK ADA" })), 400, /divisi/);
    const r = isian(); await ok(post("dua", "rancang", r)); assert.equal((await syarat("rancangan")).hasil, "belum"); await tolak(post("dua", "bukukan", { id: r.id, nomor: "JV.K" }), 409, /berubah/);
    await tolak(post("dua", "putusRancangan", { id: r.id, setuju: true }), 400, /usulan Anda sendiri/); await ok(post("sah", "putusRancangan", { id: r.id, setuju: true }));
    await tolak(post("dua", "bukukan", { id: r.id, nomor: "JV.K" }), 404, /belum terbaca/);
    const k = jurnal(tgl(28), "JV.K", [["600102", 26], ["600101", -26]]); await salin(tgl(28)); await tolak(post("dua", "bukukan", { id: r.id, nomor: "JV.K" }), 409, /belum terbaca/); await isi.lengkapiIsi(creds);
    await tolak(post("dua", "bukukan", { id: r.id, nomor: "JV.K" }), 409, /berbeda.*600102/);
    Object.assign(k, { totalAmount: 25, lastUpdate: `${dmy(HARI)} 09:10:00`, detailJournalVoucher: [{ glAccount: { no: "600102" }, amountType: "DEBIT", primeAmount: 25 }, { glAccount: { no: "600101" }, amountType: "CREDIT", primeAmount: 25 }] }); await salin(tgl(28)); await isi.lengkapiIsi(creds);
    await ok(post("dua", "bukukan", { id: r.id, nomor: "jv.k" })); assert.equal((await syarat("rancangan")).hasil, "beres");
    const dua = isian(); await ok(post("catat", "rancang", dua)); await tolak(post("dua", "bukukan", { id: dua.id, nomor: "JV.K" }), 409, /berubah/); await ok(post("catat", "bukukan", { id: dua.id, alasan: "Tidak jadi" }));
    const kk = (await ok(get("lihat", `bagian=jurnal&masa=${B}`))).jurnal.find((x: Obj) => x.nomor === "JV.K"); await ok(post("catat", "periksa", { id: id(), jurnalId: kk.id, sidik: kk.sidik, hasil: "sesuai" }));
    const at = { id: id(), kata: "koreksi", akun: "600102", alasan: "Selalu di akun ini", mulai: tgl(1), sampai: "" }; await tolak(post("catat", "usulAturan", { ...at, akun: "123" }), 400, /akun/); await ok(post("catat", "usulAturan", at)); await ok(post("sah", "putusAturan", { id: at.id, putusan: "setuju" }));
    assert.ok((await ok(get("lihat", `bagian=jurnal&masa=${B}`))).jurnal.find((x: Obj) => x.nomor === "JV.A").tanda.some((t: string) => /Menurut aturan, "koreksi"/.test(t))); await ok(post("sah", "putusAturan", { id: at.id, putusan: "akhiri", alasan: "Cukup" }));
});

test("Q578-Q585: syarat data tidak bisa dinyatakan beres, yang disahkan sama dengan yang diajukan, dan bulan yang dibuka lagi harus diajukan ulang", { skip }, async () => {
    assert.equal((await syarat("salinan")).hasil, "belum"); await q(`INSERT INTO jurnal_hari (tanggal, jumlah, dibaca_pada) SELECT d, 0, now() FROM generate_series($1::date, $2::date, '1 day') d ON CONFLICT DO NOTHING`, [tgl(1), AKHIR]); assert.equal((await syarat("salinan")).hasil, "beres");
    await tolak(post("catat", "syarat", { id: id(), bulan: B, syarat: "kas", hasil: "selesai", penjelasan: "Beres" }), 400, /dihitung dari data/); await tolak(post("catat", "syarat", { id: id(), bulan: B, syarat: "hari", hasil: "dikecualikan", penjelasan: "x" }), 400, /risikonya/);
    await q(`INSERT INTO kas_saldo (tanggal, akun, nama, saldo, dibaca_pada) VALUES ($1, '110106', 'BANK UJI 1234', 300, now()), ($1, '110120', 'Perantara', 40, now())`, [AKHIR]);
    const kas = await syarat("kas"); assert.deepEqual([kas.hasil, kas.keadaan.rinci.length], ["belum", 1], "akun perantara tidak diminta konfirmasinya");
    await q(`INSERT INTO kas_konfirmasi (id, akun, tanggal, saldo, sumber, oleh_id, oleh_nama, pada) VALUES ($1, '110106', $2, 290, 'lihat_bank', 'x', 'X', now())`, [id(), AKHIR]); assert.equal((await syarat("kas")).hasil, "beres");
    await q(`INSERT INTO idempotency_log (key, status, "databaseId", "customerNo", "transDate", amount, "createdAt", "updatedAt") VALUES ('k1', 'UNKNOWN', 1, 'C-A', $1, 10, now(), now())`, [dmy(tgl(9))]);
    // "Tidak terlihat" hanya disebut bila tanggalnya sudah terbaca lengkap SESUDAH kirimannya; sebelum itu menyuruh mencatat lagi bisa membuat pelunasan ganda.
    const ketPasti = async (cari: RegExp) => assert.match((await syarat("pasti")).keadaan.rinci.map((r: Obj) => r.ket).join("|"), cari), terbaca = (sesudah: string) => q(`INSERT INTO kasir_pelunasan_baca (database_id, tanggal, status, lengkap_pada, pemicu) VALUES ('1', $1, 'lengkap', now() + $2::interval, 'uji') ON CONFLICT (database_id, tanggal) DO UPDATE SET lengkap_pada = excluded.lengkap_pada`, [tgl(9), sesudah]);
    await ketPasti(/belum terbaca lengkap/); await terbaca("-1 hour"); await ketPasti(/belum terbaca lengkap/); await terbaca("1 hour"); await ketPasti(/Tidak terlihat di Accurate/);
    await q(`UPDATE idempotency_log SET status = 'PROCESSING' WHERE key = 'k1'`); await ketPasti(/Belum sempat dikirim/); await q(`UPDATE idempotency_log SET status = 'UNKNOWN' WHERE key = 'k1'`);
    await q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, total_amount, outstanding) VALUES (900, 'INV-LUNAS', $1, 'C-A', 10, 0)`, [dmy(tgl(3))]); await q(`INSERT INTO idempotency_log (key, status, "customerNo", "transDate", "invoiceNo", amount, "createdAt", "updatedAt") VALUES ('k0', 'UNKNOWN', 'C-A', $1, 'INV-LUNAS', 10, now(), now())`, [dmy(tgl(9))]); assert.equal((await syarat("pasti")).keadaan.jumlah, 1, "yang fakturnya sudah lunas tidak menahan"); assert.match((await syarat("pasti")).keadaan.ket, /sudah lunas/); await q(`DELETE FROM idempotency_log WHERE key = 'k0'`); await q(`DELETE FROM sales_invoice WHERE id = 900`);
    // Yang penerimaannya sudah terlihat di Accurate tidak menahan tutup buku, walau nilainya berbeda sedikit karena biaya transfer.
    await q(`INSERT INTO idempotency_log (key, status, "customerNo", "transDate", "invoiceNo", amount, "createdAt", "updatedAt") VALUES ('k3', 'UNKNOWN', 'C-A', $1, 'INV-TIBA, INV-LAIN', 5000000, now(), now())`, [dmy(tgl(9))]); assert.equal((await syarat("pasti")).keadaan.jumlah, 2);
    await q(`INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, cheque_amount) VALUES ('d', 77, '110106.TIBA', $1, 4950000)`, [tgl(9)]); await q(`INSERT INTO kasir_pelunasan_faktur (database_id, pelunasan_id, faktur_id, nomor_faktur, invoice_payment) VALUES ('d', 77, 77, 'INV-TIBA', 4950000)`);
    assert.match((await syarat("pasti")).keadaan.ket, /^1 pelunasan lain/); assert.equal((await syarat("pasti")).keadaan.jumlah, 1); await ok(kecualikan("pasti")); assert.equal((await syarat("pasti")).hasil, "dikecualikan");
    await q(`INSERT INTO idempotency_log (key, status, "customerNo", "transDate", amount, "createdAt", "updatedAt") VALUES ('k2', 'SENDING', 'C-B', $1, 10, now(), now())`, [dmy(tgl(10))]); assert.equal((await syarat("pasti")).hasil, "belum", "pengecualian lama tidak menutupi masalah baru"); await ok(kecualikan("pasti"));
    assert.equal((await syarat("hari")).hasil, "belum_terbaca"); await ok(kecualikan("hari")); await tolak(kecualikan("transfer"), 409, /berubah/); await ok(kecualikan("perantara")); await ok(kecualikan("tanggal"));
    let m = await masa(); const ajuan = (x: Obj = {}) => ({ id: id(), masa: B, sidik: m.sidik, ...x }); await tolak(post("catat", "ajukan", ajuan()), 409, /syarat belum beres/);
    for (const k of ["biaya", "klaim", "stok", "pajak"]) await ok(post("catat", "syarat", { id: id(), bulan: B, syarat: k, hasil: "selesai", penjelasan: "Sudah", nilai: 5 }));
    m = await masa(); assert.deepEqual(m.syarat.filter((s: Obj) => s.hasil !== "beres").map((s: Obj) => s.kunci), ["hari", "pasti", "perantara", "tanggal"]);
    await tolak(post("catat", "ajukan", { id: id(), masa: HARI.slice(0, 7) }), 409, /belum berakhir/); await tolak(post("catat", "ajukan", ajuan({ sidik: "lama" })), 409, /berubah/); await ok(post("dua", "ajukan", ajuan()));
    // Pengajuan yang tampil di layar dikembalikan lalu diajukan ulang: klik dari layar lama tidak mengesahkan yang baru.
    const lama = (await masa()).kini.ajuan; await ok(post("sah", "putuskan", { id: id(), ajuan: lama, masa: B, setuju: false, alasan: "Periksa lagi" })); assert.equal((await masa()).kini.ajuan, ""); await ok(post("dua", "ajukan", ajuan())); const aj = (await masa()).kini.ajuan; assert.notEqual(aj, lama);
    await tolak(post("sah", "putuskan", { id: id(), ajuan: lama, masa: B, setuju: true }), 409, /baru saja berubah/); await tolak(post("sah", "putuskan", { id: id(), masa: B, setuju: true }), 400, /tidak dikenal/);
    await tolak(post("catat", "syarat", { id: id(), bulan: B, syarat: "biaya", hasil: "dicabut", penjelasan: "x" }), 409, /sudah diajukan/); assert.deepEqual((await ok(get("sah", "jumlah=1"))).jumlah, 1); assert.equal((await ok(get("lihat", "jumlah=1"))).jumlah, 0);
    await tolak(post("dua", "putuskan", { id: id(), ajuan: aj, masa: B, setuju: true }), 400, /pengajuan Anda sendiri/); await tolak(post("sah", "putuskan", { id: id(), ajuan: aj, masa: B, setuju: false }), 400, /dibetulkan/);
    await q(`UPDATE idempotency_log SET status = 'SUCCESS' WHERE key = 'k2'`); await tolak(post("sah", "putuskan", { id: id(), ajuan: aj, masa: B, setuju: true }), 409, /berubah sesudah diajukan/); await q(`UPDATE idempotency_log SET status = 'SENDING' WHERE key = 'k2'`);
    await ok(post("sah", "putuskan", { id: id(), ajuan: aj, masa: B, setuju: true })); m = await masa(); assert.equal(m.kini.status, "ditutup"); assert.deepEqual(m.riwayat.slice(0, 2).map((r: Obj) => r.jenis), ["sahkan", "ajukan"]);
    const [{ isi: simpan }] = await q(`SELECT isi FROM tutup_buku_event WHERE jenis = 'sahkan' ORDER BY pada DESC LIMIT 1`); assert.equal(simpan.syarat.length, 17); assert.ok(simpan.saldo.some((s: Obj) => s.akun === "110301" && s.saldo === 1000));
    await tolak(post("catat", "rancang", { id: id(), tanggal: tgl(28), divisi: "DIVISI A", keterangan: "Coba", alasan: "Coba", baris: [{ akun: "600102", nilai: 1 }, { akun: "600101", nilai: -1 }] }), 409, /sudah ditutup/);
    await ok(post("sah", "buka", { id: id(), masa: B, alasan: "Ada yang tertinggal" })); assert.equal((await masa()).kini.status, "terbuka");
    await assert.rejects(q(`INSERT INTO tutup_buku_event (id, masa, jenis, alasan, oleh_id, oleh_nama, pada) VALUES ($1, $2, 'buka', '', 'x', 'X', now())`, [id(), B]), /tutup_buku_event_jenis/);
});

test("Q576: berkas bulanan memuat angka yang sama dengan layar", { skip }, async () => {
    const { GET } = await import("../../app/api/tutup-buku/unduh/route.ts"), unduh = async (u: string, k: string) => { sesi = { id: u, name: u }; return GET(new Request(`http://app.test/api/tutup-buku/unduh?${k}`)); };
    assert.equal((await unduh("luar", `bulan=${B}`)).status, 403); assert.equal((await unduh("lihat", "bulan=2026-01")).status, 400);
    const XLSX = await import("xlsx"), wb = XLSX.read(Buffer.from(await (await unduh("lihat", `bulan=${B}`)).arrayBuffer()));
    assert.deepEqual(wb.SheetNames, ["Syarat", "Riwayat", "Saldo akun", "Pencocokan", "Akun perantara", "Jurnal dibuat sendiri", "Rancangan koreksi"]);
    const saldo = XLSX.utils.sheet_to_json<Obj>(wb.Sheets["Saldo akun"], { range: 2 }); assert.equal(saldo.find((r) => r.Akun === "110301")!.Saldo, 1000);
});

test("setelan: akun perantara harus dikenal, dan dua orang yang menyimpan bersamaan tidak saling menimpa", { skip }, async () => {
    const a = await ok(get("atur", "bagian=atur")), kirim = { ...a.setelan, perantara: { "110120": { pic: "Kasir", hari: 7 } }, orang: a.setelan.orang.slice(0, 1) };
    await tolak(post("catat", "setelan", kirim), 403, /mengatur/); await tolak(post("atur", "setelan", { ...kirim, perantara: { "999": { pic: "", hari: 7 } } }), 400, /belum benar/); await ok(post("atur", "setelan", kirim)); await tolak(post("atur", "setelan", kirim), 409, /berubah/);
    const m = await masa(); assert.equal(m.syarat.length, 14); assert.equal((await ok(get("lihat", `bagian=akun&masa=${B}`))).perantara.length, 1);
});

test("jadwal: siang menyalin saldo hari ini, malam menutup saldo kemarin, dan satu langkah yang gagal tidak menghentikan yang lain", { skip }, async () => {
    const jam = (t: string, w: number) => Date.parse(`${t}T00:00:00Z`) + (w - 8) * 3_600_000, buka = async () => ({ creds, error: null }) as never, saldo = async () => (await q(`SELECT DISTINCT tanggal::text AS t FROM akun_saldo ORDER BY 1`)).map((r: Obj) => r.t);
    // Tiap tanggal 1, "kemarin" sama dengan AKHIR yang sudah dibandingkan uji di atas; hasilnya dibuang supaya putaran malam mulai dari kosong.
    await q(`DELETE FROM cocok_buku WHERE tanggal = $1`, [hari(-1)]);
    await q(`UPDATE akun_saldo SET dibaca_pada = now() - interval '2 days'`); assert.deepEqual(await jadwal.putaranBuku(jam(HARI, 11), buka), []); assert.ok(!(await saldo()).includes(HARI), "jam sinkron dilewati");
    assert.deepEqual(await jadwal.putaranBuku(jam(HARI, 10), buka), []); assert.ok((await saldo()).includes(HARI));
    pemasokGagal = true; assert.deepEqual(await jadwal.putaranBuku(jam(HARI, 2), buka), ["saldo pemasok"]); pemasokGagal = false; assert.ok((await saldo()).includes(hari(-1))); assert.equal(await jadwal.putaranBuku(jam(HARI, 5), buka), null, "putaran yang dilewati tidak menghapus tanda gagalnya");
    assert.deepEqual((await q(`SELECT DISTINCT jenis FROM cocok_buku WHERE tanggal = $1 ORDER BY 1`, [hari(-1)])).map((r: Obj) => r.jenis), ["persediaan", "piutang"]);
    // Putaran berikutnya melanjutkan yang gagal, dan sesudah lengkap tidak mengulang lagi.
    const utang = async () => (await q(`SELECT dihitung_pada AS p FROM cocok_buku WHERE tanggal = $1 AND jenis = 'utang' AND kunci = ''`, [hari(-1)])).map((r: Obj) => String(r.p)); assert.deepEqual(await utang(), []);
    assert.equal(await jadwal.putaranBuku(jam(HARI, 2) + 600_000, buka), null); assert.deepEqual(await utang(), [], "tidak diulang tiap sepuluh menit"); assert.deepEqual(await jadwal.putaranBuku(jam(HARI, 2) + 1_800_000, buka), []); const [sekali] = await utang(); assert.ok(sekali); await jadwal.putaranBuku(jam(HARI, 2) + 3_600_000, buka); assert.deepEqual(await utang(), [sekali]);
    assert.ok((await q(`SELECT last_sync_timestamp AS t FROM sync_state WHERE module = 'jurnal_ubahan'`))[0].t);
    assert.deepEqual(await jadwal.putaranBuku(jam(HARI, 10), async () => ({ creds: null, error: "sesi habis" }) as never), ["masuk Accurate"], "sesi Accurate yang mati bukan putaran yang berhasil");
});
