/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) Pemeriksaan. SKEMA SEKALI-PAKAI (LIKE public.* + 0062, 0069, 0075, 0077, 0080, 0081, 0082, 0083; DROP di akhir), route ASLI, sesi Better Auth dipalsukan. Tidak ada panggilan jaringan.
 * Yang dijaga: pemeriksaan otomatis tidak menuduh dokumen yang wajar, putusan gugur begitu isinya berubah, yang diperiksa tidak bisa memutus tentang dirinya, temuan rahasia dan pemeriksaan mendadak tidak bocor, dan laporan tidak memuat yang rahasia. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Pool } from "pg";
import { UJI_SAH } from "./aturan.ts";
import { akhirBulan, bulanGeser } from "../buku/aturan.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_periksa_${randomUUID().slice(0, 8)}`;
const TABEL = ["user", "session", "user_group", "group_permission", "branch", "item", "customer", "kontrol_audit_log", "permission_audit_log", "idempotency_override", "sync_state", "app_setting", "sales_invoice", "sales_return", "retur_barang", "kasir_pelunasan", "kasir_pelunasan_faktur", "kasir_pelunasan_baca", "kasir_kasus", "kasir_kasus_event", "idempotency_log", "invoice_outbox", "accurate_write_attempt", "tutup_hari_event", "kalender_kerja", "kirim_nota", "kasus", "kasus_bantuan", "kasus_petugas", "omzet_barang_hari", "omzet_hari_status", "ao_control_daily"];
type Obj = Record<string, unknown>;
type J = { kode: number; error?: string } & Record<string, ReturnType<JSON["parse"]>>;
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/pemeriksaan/route.ts"), uji: typeof import("./uji.ts"), lihat: typeof import("./lihat.ts"), jadwal: typeof import("./jadwal.ts"), foto: Buffer;
let sesi: { id: string; name: string } | null = null;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), B = bulanGeser(HARI.slice(0, 7), -1);
const hari = (n: number) => { const d = new Date(`${HARI}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }, dmy = (t: string) => t.split("-").reverse().join("/");
const bungkus = async (r: Response): Promise<J> => ({ ...await r.json(), kode: r.status });
const get = async (id: string, kueri: string) => { sesi = { id, name: id.toUpperCase() }; return bungkus(await rute.GET(new Request(`http://app.test/api/pemeriksaan?${kueri}`))); };
const post = async (id: string, aksi: string, b: object = {}, gambar?: Buffer) => {
    sesi = { id, name: id.toUpperCase() }; const isi = JSON.stringify({ aksi, ...b });
    if (!gambar) return bungkus(await rute.POST(new Request("http://app.test/api/pemeriksaan", { method: "POST", headers: { "content-type": "application/json" }, body: isi })));
    const fd = new FormData(); fd.set("data", isi); fd.set("foto", new File([new Uint8Array(gambar)], "a.jpg", { type: "image/jpeg" })); return bungkus(await rute.POST(new Request("http://app.test/api/pemeriksaan", { method: "POST", body: fd })));
};
const ok = async (p: Promise<J>) => { const r = await p; assert.equal(r.kode, 200, r.error); return r; };
const tolak = async (p: Promise<J>, kode: number, pesan: RegExp) => { const r = await p; assert.equal(r.kode, kode, JSON.stringify(r).slice(0, 300)); assert.match(r.error ?? "", pesan); };
const id = randomUUID;
let nomor = 0;
const jurnal = (nama: string, jenis: string, t: string, total: number, x: { divisi?: string; ket?: string; dibuat?: string } = {}) => q(`INSERT INTO jurnal_daftar (id, tanggal, nomor, jenis, divisi, total, ket, dibuat_pada, diubah_pada, dibaca_pada) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, now())`, [++nomor, t, nama, jenis, x.divisi ?? "DIVISI A", total, x.ket ?? "Keterangan yang cukup jelas", `${x.dibuat ?? t}T02:00:00Z`]);
const hasil = async (u: string, siapa = "periksa") => (await ok(get(siapa, `bagian=hasil&uji=${u}`))).rows as Obj[], kunciUji = async (u: string) => (await hasil(u)).map((r) => r.kunci).sort();
const temuanIsi = (x: Obj = {}) => ({ id: id(), judul: "Bayar dobel ke pemasok", uraian: "Dua pembayaran untuk satu LPB", bagian: "Finance", terkait: ["LPB/9"], nilai: { transaksi: 500, selisih: 500, kemungkinan: 500, terbukti: null, kembali: null }, ...x });
const langkah = (siapa: string, temuanId: string, l: string, x: Obj = {}) => post(siapa, "langkah", { id: id(), temuanId, langkah: l, catatan: `Isi ${l}`, ...x });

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
    for (const n of ["0062_pusat_barang", "0069_stok_order", "0075_gudang", "0077_pembelian", "0080_kas_bank", "0081_dana_principal", "0082_manajemen", "0083_tutup_buku"]) await pool.query(await readFile(new URL(`../../db/migrations/${n}.sql`, import.meta.url), "utf8"));
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'Divisi A', false, false), (2, 'Divisi B', false, false)`);
    for (const [u, ...izin] of [["periksa", "periksa.catat"], ["dua", "periksa.catat", "periksa.tanggapi"], ["owner", "periksa.lihat"], ["awas", "periksa.lihat", "periksa.rahasia"], ["jawab", "periksa.tanggapi"], ["lain", "periksa.tanggapi"], ["atur", "periksa.atur"], ["luar", "buku.catat", "buku.setuju"]]) {
        await q(`INSERT INTO "user" (id, name, email, role, "createdAt") VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff', now())`, [u]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [u]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [u, k]);
    }
    Object.assign(process.env, { DATABASE_URL: w.toString(), NODE_ENV: "development" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, role: "staff", email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    globalThis.fetch = (async (u: string | URL) => { throw new Error(`uji tidak boleh keluar: ${String(u)}`); }) as typeof fetch;
    foto = await (await import("sharp")).default({ create: { width: 40, height: 30, channels: 3, background: "#777" } }).jpeg().toBuffer();
    process.chdir(mkdtempSync(path.join(os.tmpdir(), "uji-periksa-")));
    [rute, uji, lihat, jadwal] = [await import("../../app/api/pemeriksaan/route.ts"), await import("./uji.ts"), await import("./lihat.ts"), await import("./jadwal.ts")];
});
after(async () => { if (!PG_URL) return; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });

test("Q588, Q599-Q610: tiap pemeriksaan menemukan yang janggal dan melewati yang wajar", { skip }, async () => {
    // Selama datanya belum terbaca, pemeriksaannya tidak dianggap berjalan, jadi tidak tampil sebagai "tidak ada".
    assert.deepEqual(await uji.jalankanUji(HARI, ["bayar_sama", "biaya_naik", "selisih_kasir"]), []); const awal = await ok(get("periksa", "bagian=uji")), kapan = (k: string) => awal.uji.find((u: Obj) => u.uji === k).dibaca; assert.deepEqual([kapan("bayar_sama"), kapan("biaya_naik"), kapan("selisih_kasir") !== null, awal.jurnalKurang > 0, (await ok(get("periksa", "bagian=hasil&uji=bayar_sama"))).dibaca], [null, null, true, true, null]);
    const bayar = (n: string, p: string, v: number, t: string) => q(`INSERT INTO kas_bayar (id, nomor, tanggal, akun, pemasok, nilai, dibaca_pada) VALUES ($1, $2, $3, '110106', $4, $5, now())`, [++nomor, n, t, p, v]), ajuan = (n: string, x: { bayar?: string; transfer?: boolean } = {}) => q(`INSERT INTO kas_ajuan (id, nomor, jenis, principal, tanggal, nilai, ditransfer, bayar_nomor, dibaca_pada) VALUES ($1, $2, 'LPB', 'PEMASOK', $3, 500, $4, $5, now())`, [id(), n, hari(-5), x.transfer ?? false, x.bayar ?? ""]);
    const utang = (n: string, p: string, v: number) => q(`INSERT INTO kas_utang (id, nomor, tanggal, jatuh_tempo, pemasok, nilai, sisa, dibaca_pada) VALUES ($1, $2, $3, $3, $4, $5, 0, now())`, [++nomor, n, hari(-20), p, v]);
    // DOBEL: dua pembayaran, satu LPB. WAJAR: dua LPB bernilai sama. SAMBUNG: tiap pembayaran menunjuk LPB-nya. JAUH: selisih 100 hari.
    for (const p of ["DOBEL", "WAJAR", "SAMBUNG"]) { await bayar(`${p}.1`, p, 500, hari(-10)); await bayar(`${p}.2`, p, 500, hari(-3)); await utang(`LPB/${p}`, p, 500); } await utang("LPB/WAJAR2", "WAJAR", 500); await ajuan("LPB/S1", { bayar: "SAMBUNG.1" }); await ajuan("LPB/S2", { bayar: "SAMBUNG.2" });
    await bayar("JAUH.1", "JAUH", 500, hari(-110)); await bayar("JAUH.2", "JAUH", 500, hari(-10));
    await ajuan("LPB/G", { transfer: true }); await ajuan("LPB/G"); await ajuan("LPB/SATU");
    await jurnal("LPB/S1", "beli", hari(-20), 500); await jurnal("SAMBUNG.1", "bayar", hari(-10), 500, { divisi: "DIVISI B" }); await jurnal("LPB/S2", "beli", hari(-20), 500); await jurnal("SAMBUNG.2", "bayar", hari(-3), 500);
    await jurnal("110106.2027.01.00001", "terima", hari(40), 90, { dibuat: hari(-1) }); await jurnal("INV/A/TELAT", "faktur", hari(-60), 70, { dibuat: hari(-20) }); await jurnal("INV/A/CEPAT", "faktur", hari(-21), 70, { dibuat: hari(-20) });
    await jurnal("IA.1", "sesuai", hari(-4), 9_000_000); await jurnal("IA.2", "sesuai", hari(-4), 1000);
    await jurnal("JV1", "tangan", hari(-2), 40, { ket: "-" }); await jurnal("JV2", "tangan", hari(-2), 40);
    await q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, customer_name, total_amount, outstanding, due_date, cabang_faktur) VALUES (1, 'INV/A/1', $1, 'C-1', 'TOKO SATU', 4000000, 1000000, $2, 'DIVISI A'), (2, 'INV/A/2', $1, 'C-2', 'TOKO DUA', 6000000, 3000000, $3, 'DIVISI B'), (3, 'INV/A/NOL', $1, 'C-2', 'TOKO DUA', 0, 0, $3, 'DIVISI A'), (4, 'RJN/A/1', $1, 'C-2', 'TOKO DUA', 0, 0, $3, 'DIVISI A')`, [dmy(hari(-15)), dmy(hari(-1)), dmy(hari(9))]);
    await q(`INSERT INTO sales_return (id, number, trans_date, customer_no, customer_name, total_amount) VALUES (1, 'RSN/1', $1, 'C-1', 'TOKO SATU', 2400000), (2, 'RSN/2', $1, 'C-2', 'TOKO DUA', 1200000)`, [dmy(hari(-5))]);
    await q(`INSERT INTO customer (id, "customerNo", name, balance) VALUES (1, 'C-1', 'TOKO SATU', -2000000), (2, 'C-2', 'TOKO DUA', -5000)`);
    await q(`INSERT INTO item (id, no, name, quantity, suspended, branch_id) VALUES (1, 'A', 'BARANG A', -2, false, 1), (2, 'B', 'BARANG B', 7, true, 1), (3, 'C', 'BARANG C', 5, false, 1), (4, 'D', 'BARANG D', 0, false, 1)`); await q(`INSERT INTO gudang_stok (gudang, item_no, jumlah, dibaca_pada) VALUES ('GD02', 'C', -1, now()), ('GD02', 'B', 3, now())`);
    // Kiriman pelunasan: yang tidak terlihat di Accurate dan fakturnya masih bersisa; bukan yang sudah tiba, yang fakturnya lunas, yang baru dikirim hari ini, atau yang belum sempat diteruskan.
    const kiriman = (k: string, faktur: string, n: number, kirim: string, status = "UNKNOWN") => q(`INSERT INTO idempotency_log (key, status, "databaseId", "customerNo", "transDate", "invoiceNo", amount, "createdAt", "updatedAt") VALUES ($1, $6, 1, 'C-2', $2, $3, $4, $5, now())`, [k, dmy(hari(-3)), faktur, n, `${kirim}T01:00:00Z`, status]);
    await kiriman("HILANG", "INV/A/2,INV/A/NOL", 3000000, hari(-1)); await kiriman("TIBA", "INV/A/1", 900000, hari(-1)); await kiriman("LUNAS", "INV/A/NOL", 900000, hari(-1)); await kiriman("BARU", "INV/A/2", 2500000, HARI); await kiriman("SIAP", "INV/A/2", 2600000, hari(-1), "PROCESSING");
    await q(`INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, cheque_amount) VALUES ('db', 5, '110106.5', $1, 895000)`, [hari(-3)]); await q(`INSERT INTO kasir_pelunasan_faktur (database_id, pelunasan_id, faktur_id, nomor_faktur, invoice_payment) VALUES ('db', 5, 1, 'INV/A/1', 895000)`);
    await q(`INSERT INTO kasir_kasus (id, nomor, tanggal, database_id, orang, jenis, nominal, pic, rincian, dibuat_oleh) VALUES (1, 'KASUS-1', $1, 'db', 'BUDI', 'selisih_setoran', -500, 'incaso', '{}', 'x'), (2, 'KASUS-2', $1, 'db', 'BUDI', 'selisih_setoran', 500, 'incaso', '{}', 'x'), (3, 'KASUS-3', $2, 'db', 'BUDI', 'selisih_setoran', 500, 'incaso', '{}', 'x')`, [hari(-9), hari(-2)]); await q(`INSERT INTO kasir_kasus_event (id, kasus_id, jenis, alasan, oleh) VALUES (1, 2, 'selesai', 'x', 'x'), (2, 1, 'catatan', 'x', 'x')`);
    await q(`INSERT INTO akun_saldo (tanggal, akun, nama, jenis, saldo, dibaca_pada) VALUES ($1, '600101', 'Listrik', 'EXPENSE', 0, now()), ($1, '600102', 'Sewa', 'EXPENSE', 0, now())`, [HARI]);
    for (const [n, listrik] of [[-3, 1e6], [-2, 1e6], [-1, 9e6]]) { const b = bulanGeser(HARI.slice(0, 7), n), j = 9000 - n; await q(`INSERT INTO laba_hari (tanggal, faktur, retur, lain, belum, dibaca_pada) VALUES ($1, 0, 0, 0, 0, now())`, [`${b}-05`]); await q(`INSERT INTO laba_jurnal (id, tanggal, total, dibaca_pada) VALUES ($1, $2, 1, now())`, [j, `${b}-05`]); await q(`INSERT INTO laba_baris (jurnal_id, urut, tanggal, nomor, divisi, akun, nilai) VALUES ($1, 1, $2, 'X', 'DIVISI A', '600101', $3), ($1, 2, $2, 'X', 'DIVISI A', '600102', 7000000)`, [j, `${b}-05`, listrik]); }
    await q(`INSERT INTO permission_audit_log (id, actor_user_id, actor_name, action, target_user_id, target_group_id, created_at) VALUES ('p1', 'atur', 'ATUR', 'user_group.assign', 'atur', 'atur', now()), ('p2', 'atur', 'ATUR', 'group_permission.add', NULL, 'atur', now()), ('p3', 'atur', 'ATUR', 'user_group.assign', 'jawab', 'jawab', now())`);
    await q(`UPDATE "user" SET "createdAt" = now() - interval '90 days' WHERE id IN ('jawab', 'lain', 'luar')`); await q(`INSERT INTO session (id, "userId", "updatedAt") VALUES ('s1', 'lain', now() - interval '3 days')`); await q(`INSERT INTO kontrol_audit_log (id, entity, entity_id, action, actor_id, created_at) VALUES ('k1', 'x', 'x', 'x', 'luar', now() - interval '70 days')`);
    for (let i = 0; i < 5; i++) await q(`INSERT INTO idempotency_override (id, lock_id, key, actor, reason, block_reason, action) VALUES ($1, 'l', 'k', 'periksa', 'x', 'x', 'x')`, [`o${i}`]);
    await q(`INSERT INTO tutup_buku_event (id, masa, jenis, oleh_id, oleh_nama, pada) VALUES ($1, $2, 'sahkan', 'x', 'X', now() - interval '1 hour')`, [id(), B]); await q(`INSERT INTO jurnal_ubah (jurnal_id, nomor, jenis, tanggal, semula, menjadi, dilihat_pada) VALUES (1, 'JV0', 'ubah', $1, 10, 25, now())`, [`${B}-05`]);
    assert.deepEqual(await uji.jalankanUji(HARI), []);
    const idJurnal = async (n: string) => String((await q(`SELECT id FROM jurnal_daftar WHERE nomor = $1`, [n]))[0].id), lalu = bulanGeser(HARI.slice(0, 7), -1);
    assert.deepEqual(Object.fromEntries(await Promise.all(UJI_SAH.filter((k) => k !== "izin_ganda").map(async (k) => [k, await kunciUji(k)]))), {
        bayar_sama: ["DOBEL|500"], lpb_ganda: ["LPB/G"], tanggal_depan: [await idJurnal("110106.2027.01.00001")], tanggal_mundur: [await idJurnal("INV/A/TELAT")], jurnal: [await idJurnal("JV1")], ubah_tutup: [B], faktur_nol: ["INV/A/NOL"], retur_tinggi: ["C-1"], stok_minus: ["GD01|A", "GD02|C"], stok_nonaktif: ["GD01|B", "GD02|B"],
        sesuai_besar: [await idJurnal("IA.1")], lintas_divisi: ["SAMBUNG.1|LPB/S1"], kredit_toko: ["C-1"], pelunasan_hilang: [createHash("md5").update("HILANG").digest("hex")], selisih_kasir: ["KASUS-1"], biaya_naik: [`${lalu}|600101|DIVISI A`], izin_sendiri: ["p1", "p2"], akun_diam: ["jawab", "luar"], pengecualian: ["periksa"] });
    assert.deepEqual(await kunciUji("izin_ganda"), ["luar"]); const [d] = await hasil("bayar_sama"); assert.equal(d.nilai, 500); assert.match(String(d.rincian), /DOBEL\.1, DOBEL\.2/);
    const [p1] = await hasil("pelunasan_hilang"); assert.match(String(p1.rincian), /belum bisa dipastikan/, "tanggalnya belum terbaca lengkap"); await q(`INSERT INTO kasir_pelunasan_baca (database_id, tanggal, status, lengkap_pada, pemicu) VALUES ('1', $1, 'lengkap', now() + interval '1 hour', 'uji')`, [hari(-3)]);
    await uji.jalankanUji(HARI, ["pelunasan_hilang"]); const [p2] = await hasil("pelunasan_hilang"); assert.match(String(p2.rincian), /tidak terlihat di Accurate/); assert.notEqual(p1.sidik, p2.sidik, "putusan lama tidak ikut berlaku");
});

test("Q611-Q613: putusan berlaku selama isinya sama, dan tidak bisa dibuat orang yang diperiksa", { skip }, async () => {
    const [d] = await hasil("stok_nonaktif"), isi = (x: Obj = {}) => ({ id: id(), uji: "stok_nonaktif", kunci: d.kunci, sidik: d.sidik, hasil: "sah", alasan: "Menunggu ditarik principal", ...x });
    await tolak(post("owner", "putus", isi()), 403, /pemeriksa/); await tolak(post("periksa", "putus", isi({ alasan: " " })), 400, /dasar/); await tolak(post("periksa", "putus", isi({ sidik: "lain" })), 409, /berubah/);
    const p = isi(); await ok(post("periksa", "putus", p)); await ok(post("periksa", "putus", p)); await tolak(post("periksa", "putus", { ...p, alasan: "Lain" }), 409, /sudah tersimpan/);
    const ringkas = async () => (await ok(get("owner", "bagian=uji"))).uji.find((u: Obj) => u.uji === "stok_nonaktif"); assert.deepEqual([(await ringkas()).jumlah, (await ringkas()).belum], [2, 1]);
    await q(`UPDATE item SET quantity = 9 WHERE no = 'B'`); await uji.jalankanUji(HARI, ["stok_nonaktif"]); const [b] = await hasil("stok_nonaktif"); assert.equal(b.kunci, d.kunci); assert.equal(b.berubah, true); assert.equal(b.putusan, null); assert.equal((await ringkas()).belum, 2);
    await q(`UPDATE item SET quantity = 0 WHERE no = 'B'`); await uji.jalankanUji(HARI, ["stok_nonaktif"]); assert.deepEqual(await kunciUji("stok_nonaktif"), ["GD02|B"], "yang sudah beres keluar sendiri");
    const [s] = await hasil("pengecualian"); await tolak(post("periksa", "putus", { id: id(), uji: "pengecualian", kunci: s.kunci, sidik: s.sidik, hasil: "sah", alasan: "Beres" }), 403, /akun Anda sendiri/); await ok(post("dua", "putus", { id: id(), uji: "pengecualian", kunci: s.kunci, sidik: s.sidik, hasil: "sah", alasan: "Accurate terputus" }));
    // Temuan tentang seorang pemeriksa dibuat pemeriksa lain; pokoknya boleh membaca, tidak boleh menutup atau mengubahnya.
    const t = temuanIsi({ judul: "Sering memakai pengecualian", asal: { uji: "pengecualian", kunci: s.kunci, sidik: s.sidik } }); await ok(post("dua", "temuan", t)); await tolak(langkah("periksa", t.id, "bukan"), 403, /akun Anda sendiri/);
    const r = await ok(get("periksa", `bagian=rinci&id=${t.id}`)); assert.deepEqual([r.langkah, r.bolehUbah, (await ok(get("periksa", "bagian=temuan"))).rows.find((x: Obj) => x.id === t.id).giliranSaya], [[], false, false]); await tolak(post("periksa", "ubah", { id: id(), temuanId: t.id, bagian: "Finance", terkait: [], catatan: "x", nilai: {}, versi: r.temuan.versi }), 403, /akun Anda sendiri/); await ok(langkah("dua", t.id, "bukan"));
    await tolak(get("jawab", "bagian=uji"), 403, /ditujukan/); await tolak(get("luar", "bagian=temuan"), 403, /belum diberi izin/);
});

test("Q613, Q617: batas diubah oleh yang berwenang, dan pemeriksaan yang gagal tidak menghapus hasil lamanya", { skip }, async () => {
    const s = (await ok(get("atur", "bagian=uji"))).setelan, kirim = (x: Obj = {}) => ({ batas: { ...s.batas, retur_tinggi: 20 }, mati: ["faktur_nol"], versi: s.versi, alasan: "Terlalu longgar", ...x });
    await tolak(post("periksa", "setelan", kirim()), 403, /mengatur/); await tolak(post("atur", "setelan", kirim({ batas: { ...s.batas, retur_tinggi: 101 } })), 400, /belum benar/); await tolak(post("atur", "setelan", kirim({ alasan: "" })), 400, /alasan/);
    const jalan = async () => Object.fromEntries((await ok(get("atur", "bagian=uji"))).uji.map((u: Obj) => [u.uji, u.dibaca])), semula = await jalan(), { versi } = await ok(post("atur", "setelan", kirim())), kini = await jalan(); assert.deepEqual(UJI_SAH.filter((k) => semula[k] !== kini[k]), ["faktur_nol", "retur_tinggi"], "hanya yang batasnya berubah dijalankan lagi"); assert.deepEqual([await kunciUji("retur_tinggi"), await kunciUji("faktur_nol")], [["C-1", "C-2"], []]); await tolak(post("atur", "setelan", kirim()), 409, /berubah/);
    await ok(post("atur", "setelan", kirim({ batas: s.batas, mati: [], versi }))); assert.deepEqual(await kunciUji("faktur_nol"), ["INV/A/NOL"]);
    await q(`ALTER TABLE kas_bayar RENAME TO kas_bayar_x`); const salah = console.error; console.error = () => {}; assert.deepEqual(await uji.jalankanUji(HARI, ["bayar_sama", "lpb_ganda"]), ["bayar_sama"]); console.error = salah; await q(`ALTER TABLE kas_bayar_x RENAME TO kas_bayar`); assert.deepEqual(await kunciUji("bayar_sama"), ["DOBEL|500"]);
});

let pertama = "";
test("Q592-Q595, Q626, Q629: satu temuan dari indikasi sampai ditutup, bergantian antara pemeriksa dan bagian", { skip }, async () => {
    const [d] = await hasil("bayar_sama"), t = temuanIsi({ asal: { uji: "bayar_sama", kunci: d.kunci, sidik: d.sidik } }); pertama = t.id;
    await tolak(post("owner", "temuan", t), 403, /pemeriksa/); await tolak(post("periksa", "temuan", temuanIsi({ nilai: { terbukti: 5, kembali: 6 } })), 400, /tidak bisa lebih besar/); await tolak(post("periksa", "temuan", temuanIsi({ nilai: { selisih: -5 } })), 400, /rupiah/);
    const r = await ok(post("periksa", "temuan", t, foto)); assert.equal(r.nomor, `TM-${HARI.slice(0, 4)}-0002`); assert.equal((await ok(post("periksa", "temuan", t))).nomor, r.nomor); assert.equal((await hasil("bayar_sama"))[0].putusan !== null, true);
    assert.equal((await ok(get("jawab", "bagian=temuan"))).rows.length, 0, "masih indikasi, bagian belum diberi tahu"); await tolak(get("jawab", `bagian=rinci&id=${t.id}`), 404, /tidak ditemukan/);
    await tolak(langkah("periksa", t.id, "buktikan"), 400, /penanggung jawab/); await tolak(langkah("periksa", t.id, "buktikan", { picId: "periksa", target: hari(3) }), 400, /orang lain/); await tolak(langkah("periksa", t.id, "buktikan", { picId: "luar", target: hari(3) }), 400, /penanggung jawab/); await tolak(langkah("periksa", t.id, "tutup"), 409, /berubah/);
    await ok(langkah("periksa", t.id, "buktikan", { picId: "jawab", target: hari(3) })); assert.deepEqual((await ok(get("jawab", "bagian=temuan"))).rows.map((x: Obj) => [x.nomor, x.giliranSaya]), [[r.nomor, true]]); assert.equal((await ok(get("jawab", "jumlah=1"))).temuan, 1); assert.equal((await ok(get("lain", "bagian=temuan"))).rows.length, 0);
    await tolak(langkah("periksa", t.id, "jelaskan"), 403, /penanggung jawab/); await tolak(langkah("lain", t.id, "jelaskan"), 404, /tidak ditemukan/);
    await ok(post("periksa", "catatan", { id: id(), temuanId: t.id, catatan: "Sumber laporan dirahasiakan", dalam: true })); await tolak(post("jawab", "catatan", { id: id(), temuanId: t.id, catatan: "x", dalam: true }), 403, /pemeriksa/); await ok(post("jawab", "catatan", { id: id(), temuanId: t.id, catatan: "Sedang dicek" }));
    const j = { id: id(), temuanId: t.id, langkah: "jelaskan", catatan: "Terkirim dua kali karena sinyal" }; await ok(post("jawab", "langkah", j, foto)); await ok(post("jawab", "langkah", j, foto)); await ok(langkah("periksa", t.id, "terima")); await ok(langkah("jawab", t.id, "perbaiki")); await tolak(langkah("jawab", t.id, "tutup"), 403, /pemeriksa/);
    const v = async () => (await ok(get("periksa", `bagian=rinci&id=${t.id}`))), nilai = { transaksi: 500, selisih: 500, kemungkinan: 500, terbukti: 500, kembali: 200 }, ubah = { temuanId: t.id, bagian: "Finance", terkait: ["LPB/9", "DOBEL.2"], picId: "jawab", target: hari(3), catatan: "Pemasok mengembalikan sebagian", nilai };
    await ok(post("periksa", "ubah", { ...ubah, id: id(), versi: (await v()).temuan.versi })); await tolak(post("periksa", "ubah", { ...ubah, id: id(), versi: "lama" }), 409, /berubah/); await ok(langkah("dua", t.id, "tutup")); assert.deepEqual([(await v()).temuan.status, (await v()).temuan.hasil], ["selesai", "Isi tutup"]);
    await tolak(post("periksa", "ubah", { ...ubah, id: id(), versi: (await v()).temuan.versi, nilai: { ...nilai, terbukti: 600 } }), 409, /ditutup/); await ok(post("periksa", "ubah", { ...ubah, id: id(), versi: (await v()).temuan.versi, nilai: { ...nilai, kembali: 500 } })); assert.equal((await v()).temuan.kembali, 500);
    const punyaPemeriksa = (await v()).riwayat.map((e: Obj) => e.jenis), punyaBagian = (await ok(get("jawab", `bagian=rinci&id=${t.id}`))); assert.deepEqual(punyaPemeriksa, ["buat", "buktikan", "catatan", "catatan", "jelaskan", "terima", "perbaiki", "ubah", "tutup", "ubah"]); assert.deepEqual(punyaBagian.riwayat.map((e: Obj) => e.jenis), ["buat", "buktikan", "catatan", "jelaskan", "terima", "perbaiki", "tutup"]); assert.equal(punyaBagian.kaitan.length, 0);
    assert.equal((await readdir(path.join(process.cwd(), "data", "private", "pengiriman"))).length, 2, "foto kiriman ulang dibuang"); assert.equal((await lihat.fotoBukti()).size, 2);
    const { GET } = await import("../../app/api/pemeriksaan/foto/[file]/route.ts"), buka = async (siapa: string, f: string) => { sesi = { id: siapa, name: siapa }; return (await GET(new Request("http://app.test/x"), { params: Promise.resolve({ file: f }) })).status; }, f = (await v()).riwayat.find((e: Obj) => e.jenis === "jelaskan").foto; assert.deepEqual([await buka("jawab", f), await buka("lain", f), await buka("owner", f), await buka("jawab", "../../.env")], [200, 404, 200, 404]);
    // Pemeriksa yang menjadi penanggung jawab tidak bisa memutus, dan masalah yang sama dihubungkan ke yang lama.
    const ulang = temuanIsi({ sebelumId: t.id }); await ok(post("periksa", "temuan", ulang)); await ok(langkah("periksa", ulang.id, "buktikan", { picId: "dua", target: hari(1) })); await ok(langkah("dua", ulang.id, "jelaskan")); await tolak(langkah("dua", ulang.id, "terima"), 403, /pemeriksa lain/); assert.equal((await ok(get("owner", `bagian=rinci&id=${ulang.id}`))).temuan.sebelum.nomor, r.nomor);
    await q(`UPDATE temuan SET ditutup_pada = now() - interval '1 hour' WHERE id = $1`, [t.id]); await q(`UPDATE uji_hasil SET pertama = now() WHERE uji = 'bayar_sama'`); assert.equal((await ok(get("owner", "bagian=temuan&semua=1"))).rows.find((x: Obj) => x.id === t.id).munculLagi, 1);
    await assert.rejects(q(`UPDATE temuan SET status = 'selesai', hasil = NULL WHERE id = $1`, [ulang.id]), /temuan_tutup/);
});

test("Q593: temuan rahasia hanya terlihat pembuat, pengawas, dan penanggung jawab sesudah terbukti", { skip }, async () => {
    const t = temuanIsi({ judul: "Laporan sensitif", rahasia: true, asal: undefined, terkait: ["INV/A/1"] }); await ok(post("periksa", "temuan", t));
    const lihatkah = async (s: string) => (await ok(get(s, "bagian=temuan"))).rows.some((x: Obj) => x.id === t.id); assert.deepEqual(await Promise.all(["periksa", "awas"].map(lihatkah)), [true, true]); for (const s of ["dua", "owner", "jawab", "atur"]) assert.equal(await lihatkah(s), false, s);
    await tolak(langkah("dua", t.id, "bukan"), 404, /tidak ditemukan/); await tolak(post("dua", "catatan", { id: id(), temuanId: t.id, catatan: "x" }), 404, /tidak ditemukan/); assert.ok(!(await ok(get("owner", "bagian=telusuri&q=INV/A/1"))).kejadian.some((k: Obj) => /temuan/.test(String(k.apa))));
    const [h] = await hasil("faktur_nol"); await ok(post("periksa", "putus", { id: id(), uji: "faktur_nol", kunci: h.kunci, sidik: h.sidik, hasil: "temuan", temuanId: t.id, alasan: "Termasuk yang sensitif" })); const lain = (await hasil("faktur_nol", "owner"))[0].putusan as Obj; assert.deepEqual([lain.hasil, lain.alasan, lain.temuanId], ["temuan", "", null]);
    await ok(langkah("periksa", t.id, "buktikan", { picId: "jawab", target: hari(2) })); assert.deepEqual([await lihatkah("jawab"), await lihatkah("dua")], [true, false]);
});

test("Q589-Q591: sampel menyebut alasannya, dan pemeriksaan mendadak tidak bocor sebelum tanggalnya", { skip }, async () => {
    for (let i = 1; i <= 12; i++) await jurnal(`INV/S/${i}`, "faktur", hari(-3), i * 1000);
    const isi = (x: Obj = {}) => ({ id: id(), judul: "Sampel faktur", sumber: "faktur", dari: hari(-70), sampai: HARI, divisi: "", jumlah: { besar: 2, perlu: 1, belum: 3, acak: 2 }, ...x }), s = isi(), butir = async (k: string, siapa = "periksa") => (await ok(get(siapa, `bagian=butir&id=${k}`)));
    await tolak(post("periksa", "sampel", isi({ jumlah: { acak: 51 } })), 400, /1 sampai 50/); await tolak(post("periksa", "sampel", isi({ divisi: "TIDAK ADA" })), 400, /Tidak ada transaksi/); assert.equal((await ok(post("periksa", "sampel", s))).terpilih, 8); await ok(post("periksa", "sampel", s));
    const b = (await butir(s.id)).butir as Obj[]; assert.equal(new Set(b.map((x) => x.rujukan)).size, 8); assert.deepEqual(b.slice(0, 2).map((x) => x.rujukan), ["INV/S/12", "INV/S/11"]); assert.deepEqual([b[2].rujukan, b[2].alasan], ["INV/A/TELAT", "Ada hasil pemeriksaan otomatisnya"]);
    const dua = isi({ jumlah: { belum: 50 } }); await ok(post("periksa", "sampel", dua)); assert.ok(((await butir(dua.id)).butir as Obj[]).every((x) => !b.some((y) => y.rujukan === x.rujukan)), "yang sudah pernah terpilih dilewati");
    await tolak(post("periksa", "butir", { id: b[0].id, hasil: "tidak", semula: "belum" }), 400, /tidak sesuai/); const x = { id: b[0].id, hasil: "tidak", catatan: "Tanda terima tidak ada", semula: "belum" }; await ok(post("periksa", "butir", x, foto)); await ok(post("periksa", "butir", x, foto)); await tolak(post("dua", "butir", { ...x, hasil: "sesuai" }), 409, /berubah/); await tolak(post("periksa", "akhiri", { id: s.id, ringkasan: "Selesai" }), 409, /7 baris/);
    await ok(post("periksa", "temuan", temuanIsi({ judul: "Tanda terima hilang", butirId: b[0].id }))); assert.match(((await butir(s.id)).butir as Obj[])[0].temuan as string, /^TM-/); await tolak(post("periksa", "temuan", temuanIsi({ butirId: b[1].id })), 409, /berubah/);
    for (const y of b.slice(1)) await ok(post("periksa", "butir", { id: y.id, hasil: "sesuai", semula: "belum" })); await ok(post("periksa", "akhiri", { id: s.id, ringkasan: "Satu tidak sesuai" })); await tolak(post("periksa", "butir", { id: b[1].id, hasil: "tidak", catatan: "x", semula: "sesuai" }), 409, /sudah selesai/);
    const m = { id: id(), jenis: "mendadak", judul: "Hitung kas", lingkup: "Kas besar", bagian: "Kasir", jadwal: hari(2), butir: ["Hitung uang", "Cocokkan catatan", "Hitung uang"] }; await tolak(post("periksa", "jadwal", { ...m, jadwal: hari(-1) }), 400, /mulai hari ini/); await ok(post("periksa", "jadwal", m)); await tolak(post("periksa", "mulai", { id: m.id }), 409, /Belum tanggalnya/);
    const ada = async (siapa: string) => (await ok(get(siapa, "bagian=jadwal"))).rows.some((r: Obj) => r.id === m.id); assert.deepEqual([await ada("periksa"), await ada("owner"), await ada("awas")], [true, false, true]); await tolak(get("owner", `bagian=butir&id=${m.id}`), 404, /tidak ditemukan/);
    await q(`UPDATE periksa SET jadwal = $2 WHERE id = $1`, [m.id, HARI]); assert.equal(await ada("owner"), false, "belum dimulai"); await ok(post("periksa", "mulai", { id: m.id })); assert.equal(await ada("owner"), true); await ok(post("periksa", "tambah", { id: m.id, rujukan: "899990001" })); await ok(post("periksa", "tambah", { id: m.id, rujukan: "899990001" })); assert.equal((await butir(m.id, "owner")).butir.length, 3); await ok(post("periksa", "akhiri", { id: m.id, batal: true, ringkasan: "Ditunda" }));
});

test("Q614-Q621: risiko memakai angka dari data, batasnya hanya diubah yang berwenang, kewajiban berulang maju sendiri", { skip }, async () => {
    const r = (x: Obj = {}) => ({ id: id(), kategori: "Keuangan", uraian: "Piutang macet", akibat: "Kas kurang", pic: "Finance", peluang: 4, dampak: 5, tindakan: "Tahan order", sisaPeluang: 2, sisaDampak: 4, ukuran: "", batas: null, tinjau: hari(30), ...x }), baru = r();
    await tolak(post("periksa", "risiko", r({ sisaPeluang: 5, sisaDampak: 5 })), 400, /sesudah tindakan/); await tolak(post("periksa", "risiko", r({ ukuran: "piutang_lewat", batas: 20 })), 403, /Batas risiko/); await tolak(post("atur", "risiko", r({ ukuran: "piutang_lewat" })), 400, /keduanya/); await tolak(post("owner", "risiko", baru), 403, /pemeriksa/);
    const { versi } = await ok(post("periksa", "risiko", baru)); const v2 = (await ok(post("atur", "risiko", { ...baru, versi, ukuran: "piutang_lewat", batas: 20 }))).versi; await tolak(post("periksa", "risiko", { ...baru, versi }), 409, /berubah/); await tolak(post("periksa", "risiko", { ...baru, versi: v2, status: "selesai", ukuran: "piutang_lewat", batas: 20 }), 400, /tidak berlaku/);
    const d = await ok(get("owner", "bagian=risiko")); assert.equal(d.risiko[0].batas, 20); assert.deepEqual([d.ukuran.piutang_lewat, d.ukuran.toko_besar, d.ukuran.divisi_besar, d.ukuran.retur, d.ukuran.stok_kosong], [25, 100, 60, 36, 2]);
    const k = { id: id(), kategori: "Pajak", nama: "Lapor PPN", jatuhTempo: "2027-01-31", ulang: "bulan", ingatHari: 7, pic: "Tax", rujukan: "", tahan: false }; await tolak(post("periksa", "kewajiban", { ...k, ingatHari: 400 }), 400, /365/); const kv = (await ok(post("periksa", "kewajiban", k))).versi; await tolak(post("periksa", "selesaiKewajiban", { id: k.id, versi: kv, catatan: "" }), 400, /bukti/);
    assert.equal((await ok(post("periksa", "selesaiKewajiban", { id: k.id, versi: kv, catatan: "Bukti terima 123" }))).berikut, "2027-02-28"); await tolak(post("periksa", "selesaiKewajiban", { id: k.id, versi: kv, catatan: "Dua kali" }), 409, /berubah/); assert.equal((await ok(get("owner", "bagian=risiko"))).kewajiban[0].jatuhTempo, "2027-02-28");
});

test("Q627: urutan kejadian satu dokumen dari Accurate dan aplikasi ini", { skip }, async () => {
    await q(`INSERT INTO kasir_pelunasan (database_id, pelunasan_id, nomor, tanggal, metode, cheque_amount) VALUES ('db', 1, '110106.9', $1, 'BANK_TRANSFER', 70)`, [hari(-1)]); await q(`INSERT INTO kasir_pelunasan_faktur (database_id, pelunasan_id, faktur_id, nomor_faktur, invoice_payment) VALUES ('db', 1, 9, 'INV/A/TELAT', 70)`); await q(`INSERT INTO invoice_outbox (order_id, customer_no, accurate_number, queued_by, created_at) VALUES ('o', 'C-1', 'INV/A/TELAT', 'SALES A', $1)`, [`${hari(-21)}T01:00:00Z`]);
    const r = await ok(get("owner", `bagian=telusuri&q=${encodeURIComponent("inv/a/telat")}`)); assert.deepEqual(r.kejadian.map((k: Obj) => k.apa).filter((x: string) => !/^Diperiksa/.test(x)), ["Order dikirim dari Form Order", "Faktur penjualan dibuat", "Pelunasan", "Perlu diperiksa: Dokumen yang baru dicatat jauh sesudah tanggalnya"]); assert.equal((await ok(get("owner", "bagian=telusuri&q=TIDAKADA"))).kejadian.length, 0); await tolak(get("owner", "bagian=telusuri&q=IN"), 400, /lengkap/);
});

test("Q630, Q631: laporan disahkan pemeriksa, tidak memuat yang rahasia, dan tidak berubah sesudah terbit", { skip }, async () => {
    const pindah = `${akhirBulan(B)}T03:00:00Z`; await q(`UPDATE temuan SET dibuat_pada = $1`, [pindah]); await q(`UPDATE temuan SET ditutup_pada = $1 WHERE id = $2`, [pindah, pertama]);
    assert.equal((await ok(get("owner", `bagian=laporan&bulan=${B}`))).laporan, null); const { laporan: l, sidik } = await ok(get("periksa", `bagian=laporan&bulan=${B}`)); assert.deepEqual([l.kini.baru, l.kini.ditutup, l.kini.terbuka, l.kini.berulang, l.kini.tanpaPic, l.kini.terbukti, l.kini.kembali, l.lalu.baru, l.kini.dicatat, l.lalu.dicatat, l.kini.transaksi], [3, 1, 2, 1, 0, 500, 500, null, true, false, null], "bulan sebelum Pemeriksaan dipakai kosong, bukan nol"); assert.ok(!JSON.stringify(l).includes("sensitif"));
    const p = { id: id(), bulan: B, catatan: "Satu pembayaran dobel sudah kembali" }; await tolak(post("periksa", "laporan", { ...p, bulan: HARI.slice(0, 7) }), 400, /berakhir/); await tolak(post("owner", "laporan", p), 403, /pemeriksa/); await tolak(post("periksa", "laporan", { ...p, sidik: "lama" }), 409, /baru saja berubah/); await ok(post("periksa", "laporan", { ...p, sidik })); await ok(post("periksa", "laporan", p));
    await q(`UPDATE temuan SET judul = 'Diganti'`); const t = await ok(get("owner", `bagian=laporan&bulan=${B}&id=${p.id}`)); assert.equal(t.terbit[0].catatan, p.catatan); assert.ok(t.laporan.temuan.every((x: Obj) => x.judul !== "Diganti"));
});

test("jadwal hanya menjalankan yang hasilnya sudah lama, di luar jam sinkron", { skip }, async () => {
    const jam = (w: number) => Date.parse(`${HARI}T00:00:00Z`) + (w - 8) * 3_600_000, kapan = async () => new Set((await q(`SELECT last_sync_timestamp AS t FROM sync_state WHERE module LIKE 'uji:%'`)).map((r: Obj) => String(r.t)));
    await q(`UPDATE sync_state SET last_sync_timestamp = $1 WHERE module LIKE 'uji:%'`, [new Date(jam(6)).toISOString()]); await jadwal.putaranPeriksa(jam(11)); assert.equal((await kapan()).size, 1, "jam sinkron dilewati"); await jadwal.putaranPeriksa(jam(8)); assert.equal((await kapan()).size, 1); await q(`UPDATE sync_state SET last_sync_timestamp = $1 WHERE module = 'uji:jurnal'`, [new Date(jam(9)).toISOString()]);
    assert.deepEqual(await jadwal.putaranPeriksa(jam(10)), []); assert.deepEqual(await kapan(), new Set([new Date(jam(9)).toISOString(), new Date(jam(10)).toISOString()]));
});
