/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) Dana Marketing. SKEMA SEKALI-PAKAI (LIKE public.* + 0062, 0069, 0075, 0080, 0081; DROP di akhir), route ASLI, sesi Better Auth dan Accurate dipalsukan.
 * Yang dijaga: dana tidak terpotong dua kali, item CL dan data contoh tidak pernah memotong buku ini, pembayaran yang dananya kurang tertahan sampai ada izin, pemindahan butuh ketentuan dan orang kedua,
 * pemakaian sebelum saldo awal tidak dipotong lagi, dan satu dokumen Accurate yang gagal dibaca tidak menghapus salinan lama maupun menahan dokumen lain. */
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
const skema = `uji_dana_${randomUUID().slice(0, 8)}`, ASAL = "http://accurate.uji";
const TABEL = ["user", "user_group", "group_permission", "branch", "item", "customer", "kontrol_audit_log", "sync_state", "app_setting", "accurate_oauth_session", "omzet_barang_hari", "omzet_hari_status", "sales_invoice", "principal", "principal_variant", "principal_alias",
    "off_batch", "off_batch_item", "off_payment", "off_refund", "off_potong_tagihan"];
type Obj = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- jawaban rute dibaca longgar di uji
type J = { kode: number; error?: string } & Record<string, any>;
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/dana/route.ts"), cermin: typeof import("./cermin.ts"), buku: typeof import("./db.ts");
let sesi: { id: string; name: string } | null = null, gagalAccurate = false, dibuka: string[] = [];
const gagalDokumen = new Set<string>();
const fetchAsli = globalThis.fetch, isiAccurate = new Map<string, Obj[]>(), creds = { accessToken: "t", sessionHost: ASAL, sessionId: "s" } as never;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const hari = (n: number) => { const d = new Date(`${HARI}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dmy = (t: string) => t.split("-").reverse().join("/");
const sebagai = (id: string) => { sesi = { id, name: id.toUpperCase() }; };
const bungkus = async (r: Response): Promise<J> => ({ ...await r.json(), kode: r.status });
const get = async (id: string, kueri: string) => { sebagai(id); return bungkus(await rute.GET(new Request(`http://app.test/api/dana?${kueri}`))); };
const post = async (id: string, aksi: string, b: object = {}) => { sebagai(id); return bungkus(await rute.POST(new Request("http://app.test/api/dana", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ aksi, ...b }) }))); };
const ok = async (p: Promise<J>) => { const r = await p; assert.equal(r.kode, 200, r.error); return r; };
const tolak = async (p: Promise<J>, kode: number, pesan: RegExp) => { const r = await p; assert.equal(r.kode, kode, JSON.stringify(r).slice(0, 300)); assert.match(r.error ?? "", pesan); };
const sumber = (nama: string, x: object = {}) => ({ id: randomUUID(), principal: "KNR", nama, jenis: "anggaran", mulai: hari(-60), berakhir: hari(120), bolehPindah: false, ketentuan: "", bukti: "SURAT/001", cabang: "", area: "", merek: "", program: "", aktif: true, ...x });
const masuk = (sumberId: string, nilai: number, x: object = {}) => ({ id: randomUUID(), sumberId, jenis: "masuk", tanggal: hari(-20), nilai, bukti: "TRF/001", keterangan: "", ...x });
const buka = async (id: string) => (await ok(get("lihat", "bagian=ringkas"))).sumber.find((s: Obj) => s.id === id);
let nomor = 0;
/** Satu pengajuan OFF Program; `item` = [beban, nominal, sudah dibayar]. */
async function off(principal: string, item: [string, number, boolean?][], x: Obj = {}): Promise<string> {
    const id = randomUUID(), n = ++nomor, b: Obj = { id, no_pengajuan: `OFF/${String(n).padStart(4, "0")}`, gelombang: "1", principle_code: principal, principle_name: principal, bulan: HARI.slice(5, 7), tahun: HARI.slice(0, 4), supervisor_name: "SPV", status: "Submitted to SM", sm_status: "Approved by SM", claim_status: "Approved", om_status: "Approved", finance_status: "Pending", final_status: "Open", created_by: "spv", submitted_at: new Date(Date.now() - (1000 - n) * 60_000), created_at: new Date(), updated_at: new Date(), ...x }, k = Object.keys(b);
    await q(`INSERT INTO off_batch (${k.join(", ")}) VALUES (${k.map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(b));
    for (const [i, [beban, nominal, bayar]] of item.entries()) await q(`INSERT INTO off_batch_item (id, batch_id, item_no, row_no, nama_program, toko, nominal, beban, finance_payment_status, finance_paid_at, finance_paid_amount, created_at, updated_at) VALUES ($1, $2, $3, $3, 'DISPLAY', $4, $5, $6, $7, $8, $9, now(), now())`, [randomUUID(), id, i + 1, `TOKO ${i}`, nominal, beban, bayar ? "paid" : "unpaid", bayar ? new Date(Date.now() - 60_000).toISOString().slice(0, 23) : null, bayar ? nominal : 0]);
    return id;
}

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
    const baca = (n: string) => readFile(new URL(`../../db/migrations/${n}.sql`, import.meta.url), "utf8"), ddl = await baca("0081_dana_principal");
    for (const n of ["0062_pusat_barang", "0069_stok_order", "0075_gudang", "0080_kas_bank"]) await pool.query(await baca(n));
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "dana marketing dan profil principal")!;
    assert.equal((await pool.query(m.sudahAda)).rowCount, 0, "belum ada");
    await pool.query(ddl); await pool.query(ddl); // idempoten
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1);
    const rapi = (s: string) => s.slice(s.indexOf("SET lock_timeout")).replace(/\s+/g, " ").trim();
    assert.equal(rapi(m.sql), rapi(ddl), "entri migrate-pg sama dengan berkas 0081");
    for (const [id, ...izin] of [["lihat", "dana.lihat"], ["catat", "dana.catat"], ["setuju", "dana.setuju"], ["dua", "dana.catat", "dana.setuju"], ["luar", "gudang.lihat"]]) {
        await q(`INSERT INTO "user" (id, name, email, role) VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff')`, [id]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [id]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [id, k]);
    }
    for (const [id, code, nama, awalan] of [["p1", "KNR", "PT PRINCIPAL KENARI", "K9"], ["p2", "MLT", "PT PRINCIPAL MELATI", "M9"], ["p3", "SPI", "PT PRINCIPAL SEPI", "S9"], ["p4", "WLT", "PT PRINCIPAL WALET", "W9"], ["p5", "TRT", "PT PRINCIPAL TERATAI", "T9"], ["p6", "BLK", "PT PRINCIPAL BELIMBING", "B9"], ["p7", "JMB", "PT PRINCIPAL JAMBU", "J9"], ["p8", "SLK", "PT PRINCIPAL SALAK", "S8"]]) {
        await q(`INSERT INTO principal (id, code, name, is_active) VALUES ($1, $2, $3, true)`, [id, code, nama]);
        await q(`INSERT INTO principal_alias (id, alias_norm, principal_id, variant_key, alias_asli, jenis, sumber) VALUES ($1, lower($2), $3, NULL, $2, 'kode_master_barang', 'uji')`, [randomUUID(), awalan, id]);
    }
    Object.assign(process.env, { DATABASE_URL: w.toString(), NODE_ENV: "development", ACCURATE_SYNC_USER_ID: "uji-dana", ACCURATE_TOKEN_ENCRYPTION_KEY: "kunci-uji-dana" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, role: "staff", email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    globalThis.fetch = (async (alamat: string | URL, init?: RequestInit) => {
        const u = new URL(String(alamat)), balas = (x: object) => new Response(JSON.stringify(x), { headers: { "content-type": "application/json" } });
        assert.equal(u.origin, ASAL, "uji tidak boleh keluar");
        assert.equal((init?.method ?? "GET").toUpperCase(), "GET", "Accurate hanya dibaca");
        if (gagalAccurate) return balas({ s: false, d: ["Data tidak bisa dibaca"] });
        const [jenis, layanan] = u.pathname.split("/api/")[1].split("/"), semua = isiAccurate.get(jenis) ?? [];
        if (layanan === "detail.do") { const id = u.searchParams.get("id")!; dibuka.push(id); return gagalDokumen.has(id) ? balas({ s: false, d: ["Dokumen terkunci"] }) : balas({ s: true, d: semua.find((x) => String(x.id) === id) }); }
        const t = u.searchParams.get("filter.transDate.val"), d = semua.filter((x) => !t || x.transDate === t);
        return balas({ s: true, d, sp: { pageCount: 1, rowCount: d.length } });
    }) as typeof fetch;
    process.chdir(mkdtempSync(path.join(os.tmpdir(), "uji-dana-")));
    [rute, cermin, buku] = [await import("../../app/api/dana/route.ts"), await import("./cermin.ts"), await import("./db.ts")];
});
after(async () => { if (!PG_URL) return; globalThis.fetch = fetchAsli; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });

const UTAMA = sumber("Anggaran promo 2026");
test("izin: tanpa izin ditolak, yang hanya melihat tidak bisa mencatat, dan koreksi hanya untuk penyetuju", { skip }, async () => {
    await tolak(get("luar", "bagian=ringkas"), 403, /belum diberi izin/);
    await tolak(post("lihat", "sumber", UTAMA), 403, /./);
    await tolak(post("catat", "sumber", sumber("Tanpa bukti", { bukti: " " })), 400, /nomor surat/);
    await tolak(post("catat", "sumber", sumber("Asing", { principal: "ZZZ" })), 400, /Pilih principalnya/);
    await ok(post("catat", "sumber", UTAMA));
    assert.equal((await ok(post("catat", "sumber", UTAMA))).ulang, true, "tombol yang terkirim dua kali tidak menggandakan");
    await tolak(post("catat", "mutasi", masuk(UTAMA.id, -5, { jenis: "koreksi", keterangan: "salah catat" })), 403, /penyetuju/);
});

test("Q241-Q242: saldo dari dana masuk, cadangan OM, dan pembayaran; item CL dan data contoh tidak ikut", { skip }, async () => {
    await ok(post("catat", "mutasi", masuk(UTAMA.id, 100_000_000, { jenis: "saldo_awal" })));
    await tolak(post("catat", "mutasi", masuk(UTAMA.id, 5, { jenis: "saldo_awal" })), 409, /sudah dicatat/);
    const cadang = await off("KNR", [["DM", 30_000_000], ["CL", 9_000_000]]), lunas = await off("KNR", [["DM", 20_000_000, true], ["CL", 7_000_000, true]]);
    await off("KNR", [["DM", 55_000_000]], { created_by: "dummy-spv" }); await off("KNR", [["CL", 44_000_000]]);
    const rencana = await off("KNR", [["dm ", 10_000_000]], { om_status: "Pending" }), draf = await off("KNR", [["DM", 1_000_000]], { status: "Draft", sm_status: "Pending", om_status: "Pending" });
    assert.equal(await buku.kaitkanOtomatis(HARI), 3);
    assert.equal(await buku.kaitkanOtomatis(HARI), 0, "diulang tidak menggandakan");
    const s = (await buka(UTAMA.id)).buku;
    assert.deepEqual([s.awal, s.cadang, s.realisasi, s.rencana, s.tersedia, s.proyeksi], [100_000_000, 30_000_000, 20_000_000, 10_000_000, 50_000_000, 40_000_000], "contoh Q242: 100, 30, 20, 10 menjadi 50 dan 40");
    // Cadangan yang dibayar pindah menjadi realisasi; saldo yang tersedia tidak terpotong dua kali.
    await q(`UPDATE off_batch_item SET finance_payment_status = 'paid', finance_paid_amount = 30000000, finance_paid_at = now() WHERE batch_id = $1 AND beban = 'DM'`, [cadang]);
    const t = (await buka(UTAMA.id)).buku;
    assert.deepEqual([t.cadang, t.realisasi, t.tersedia], [0, 50_000_000, 50_000_000]);
    // Uang yang dikembalikan toko dibagi menurut bagian DM di pengajuannya (20 dari 27 juta).
    await q(`INSERT INTO off_refund (id, batch_id, refund_no, refund_amount, refund_method, refund_date, status, created_at, updated_at) VALUES ('r1', $1, 1, 2700000, 'Transfer', $2, 'Verified', now(), now()), ('r2', $1, 2, 999999, 'Transfer', $2, 'Pending', now(), now())`, [lunas, HARI]);
    assert.equal((await buka(UTAMA.id)).buku.realisasi, 48_000_000);
    const r = await ok(get("lihat", `bagian=rincian&id=${UTAMA.id}`)), nyata = r.buku.filter((x: Obj) => x.tahap === "tercatat").reduce((n: number, x: J) => n + x.nilai, 0);
    assert.equal(nyata, 52_000_000, "jumlah baris buku yang tercatat sama dengan saldonya sebelum rencana");
    assert.equal((await ok(get("lihat", "bagian=ringkas"))).contoh, 1);
    await q(`UPDATE off_batch SET om_status = 'Cancelled', status = 'Cancelled by OM' WHERE id = ANY($1)`, [[rencana, draf]]);
    assert.equal((await buka(UTAMA.id)).buku.rencana, 0, "pengajuan yang batal melepas rencananya");
});

test("Q243: pembayaran yang dananya kurang tertahan, izin berlaku sampai kekurangan yang dilihat", { skip }, async () => {
    const besar = await off("KNR", [["DM", 60_000_000]]);
    assert.match(await buku.periksaBayarDana(besar, HARI) ?? "", /kurang Rp 8\.000\.000/, "sumbernya dipilih saat itu juga walaupun jadwalnya belum jalan");
    const kecil = await off("KNR", [["DM", 1_000_000]]);
    assert.match(await buku.periksaBayarDana(kecil, HARI) ?? "", /kurang Rp 1\.000\.000/);
    const d = await ok(get("lihat", "bagian=dokumen&jenis=off&belum=0")), k = d.rows.find((x: Obj) => x.rujukan === besar).kaitan;
    await tolak(post("catat", "izinkan", { kaitanId: k.id, kurang: 8_000_000, alasan: "dana susulan" }), 403, /./);
    await tolak(post("setuju", "izinkan", { kaitanId: k.id, kurang: 5_000_000, alasan: "dana susulan" }), 409, /baru saja diubah/);
    await ok(post("setuju", "izinkan", { kaitanId: k.id, kurang: 8_000_000, alasan: "Dana susulan minggu depan" }));
    assert.equal(await buku.periksaBayarDana(besar, HARI), null);
    await q(`UPDATE off_batch_item SET nominal = 61000000 WHERE batch_id = $1`, [besar]);
    assert.match(await buku.periksaBayarDana(besar, HARI) ?? "", /kurang Rp 9\.000\.000/, "kekurangan yang bertambah harus diputuskan lagi");
    const id = masuk(UTAMA.id, 20_000_000);
    await ok(post("catat", "mutasi", id));
    assert.deepEqual([await buku.periksaBayarDana(besar, HARI), await buku.periksaBayarDana(kecil, HARI)], [null, null]);
    assert.equal(await buku.periksaBayarDana(await off("SPI", [["DM", 5_000_000]]), HARI), null, "principal tanpa buku dana tidak ditahan");
    await tolak(post("catat", "batal_mutasi", { id: id.id, alasan: "" }), 400, /alasan/);
    await ok(post("catat", "batal_mutasi", { id: id.id, alasan: "Salah rekening" }));
    assert.match(await buku.periksaBayarDana(besar, HARI) ?? "", /kurang/);
    await ok(post("catat", "mutasi", masuk(UTAMA.id, 48_000_000)));
    assert.equal((await buka(UTAMA.id)).buku.tersedia, 38_000_000);
});

test("sumber dana dipilih orang bila lebih dari satu atau dibatasi, dan izinnya tidak ikut pindah", { skip }, async () => {
    const [a, b] = [sumber("Dana A", { principal: "MLT" }), sumber("Dana B", { principal: "MLT" })], area = sumber("Khusus kota", { principal: "SPI", area: "PALOPO" });
    for (const x of [a, b, area]) await ok(post("catat", "sumber", x));
    const milik = await off("MLT", [["DM", 3_000_000]]);
    assert.match(await buku.periksaBayarDana(milik, HARI) ?? "", /belum punya sumber dana/, "tanpa sumber tidak boleh lolos hanya karena petugas belum memilih");
    assert.match(await buku.periksaBayarDana(await off("SPI", [["DM", 1_000_000]]), HARI) ?? "", /belum punya sumber dana/);
    assert.equal(await buku.periksaBayarDana(await off("SPI", [["DM", 1_000_000]], { tahun: "2020", bulan: "01" }), HARI), null, "pengajuan sebelum buku dana dipakai tidak ditahan");
    assert.equal(await buku.periksaBayarDana(await off("MLT", [["CL", 1_000_000]]), HARI), null);
    assert.equal(await buku.kaitkanOtomatis(HARI), 0, "dua sumber, atau satu yang dibatasi area, tidak ditebak");
    await tolak(post("catat", "pilih_sumber", { jenis: "off", rujukan: milik, sumberId: UTAMA.id }), 409, /principal lain/);
    await ok(post("catat", "pilih_sumber", { jenis: "off", rujukan: milik, sumberId: a.id }));
    const k = (await ok(get("lihat", "bagian=dokumen&jenis=off&principal=MLT&belum=0"))).rows[0].kaitan;
    await ok(post("setuju", "izinkan", { kaitanId: k.id, kurang: 3_000_000, alasan: "Menunggu surat" }));
    await tolak(post("catat", "pilih_sumber", { jenis: "off", rujukan: milik, sumberId: b.id }), 409, /baru saja diubah/);
    await ok(post("catat", "pilih_sumber", { jenis: "off", rujukan: milik, sumberId: b.id, kaitanId: k.id }));
    assert.match(await buku.periksaBayarDana(milik, HARI) ?? "", /Dana B/);
    assert.equal((await q(`SELECT count(*)::int AS n FROM dana_kaitan WHERE rujukan = $1`, [milik]))[0].n, 2, "pilihan lama tetap tersimpan");
    await q(`UPDATE off_batch SET principle_code = 'KNR' WHERE id = $1`, [milik]);
    assert.deepEqual([(await buka(b.id)).buku.cadang, /belum punya sumber dana/.test(await buku.periksaBayarDana(milik, HARI) ?? "")], [0, true], "pengajuan yang pindah principal tidak memakai dana principal lama");
    assert.equal((await ok(get("lihat", "bagian=dokumen&jenis=off&belum=1"))).rows.find((x: Obj) => x.rujukan === milik)?.kaitan.abai, "Sekarang tercatat milik principal lain", "tampil lagi di daftar yang harus dipilih");
    await q(`UPDATE off_batch SET principle_code = 'MLT' WHERE id = $1`, [milik]);
    await tolak(post("catat", "sumber", { ...b, aktif: false, versi: (await buka(b.id)).versi }), 409, /Masih ada pengajuan/);
});

test("saldo awal sudah memuat pemakaian sebelumnya, jadi pembayaran lama tidak dipotong lagi", { skip }, async () => {
    const s = sumber("Buku walet", { principal: "WLT" }), bayar = await off("WLT", [["DM", 4_000_000, true], ["DM", 6_000_000, true]]);
    await q(`UPDATE off_batch_item SET finance_paid_at = finance_paid_at - interval '10 days' WHERE batch_id = $1 AND nominal = 4000000`, [bayar]);
    await ok(post("catat", "sumber", s));
    await ok(post("catat", "mutasi", masuk(s.id, 20_000_000, { jenis: "saldo_awal", tanggal: hari(-5) })));
    await tolak(post("catat", "mutasi", masuk(s.id, 1_000_000, { tanggal: hari(-6) })), 409, /Saldo awal dana ini mulai/);
    await buku.kaitkanOtomatis(HARI);
    const r = await ok(get("lihat", `bagian=rincian&id=${s.id}`)), b = r.sumber.buku;
    assert.deepEqual([b.awal, b.realisasi, b.tersedia], [20_000_000, 6_000_000, 14_000_000]);
    assert.deepEqual(r.buku.map((x: J) => [x.macam, x.nilai, x.tahap]).sort(), [["OFF Program dibayar", -4_000_000, "abai"], ["OFF Program dibayar", -6_000_000, "tercatat"], ["Saldo awal", 20_000_000, "tercatat"]].sort());
    assert.match(r.buku.find((x: J) => x.tahap === "abai").ket, /sebelum saldo awal/);
    await off("WLT", [["DM", 30_000_000, true]]); await buku.kaitkanOtomatis(HARI);
    assert.match((await ok(get("lihat", "bagian=ringkas"))).tugas.find((t: Obj) => t.kode === `minus:${s.id}`).judul, /minus Rp 16\.000\.000/);
    const lain = sumber("Buku walet lama", { principal: "WLT", program: "LAMA" });
    await ok(post("catat", "sumber", lain)); await ok(post("catat", "mutasi", masuk(lain.id, 1_000_000)));
    await tolak(post("catat", "mutasi", masuk(lain.id, 5_000_000, { jenis: "saldo_awal", tanggal: hari(-5) })), 409, /lebih lama dari tanggal ini/);
});

test("menutup sumber atau menggeser tanggalnya bukan jalan membayar pengajuan yang ditahan", { skip }, async () => {
    const s = sumber("Khusus kota teratai", { principal: "TRT", area: "PALOPO" }), o = await off("TRT", [["DM", 2_000_000]]);
    await ok(post("catat", "sumber", s));
    assert.match(await buku.periksaBayarDana(o, HARI) ?? "", /belum punya sumber dana/);
    const versi = async () => (await buka(s.id)).versi;
    await tolak(post("catat", "sumber", { ...s, aktif: false, versi: await versi() }), 409, /1 pengajuan bisa dibayar tanpa sumber dana, misalnya OFF\//);
    await tolak(post("catat", "sumber", { ...s, mulai: hari(40), versi: await versi() }), 409, /tanpa sumber dana/);
    await ok(post("catat", "sumber", { ...s, nama: "Khusus kota teratai 2", versi: await versi() }));
    await ok(post("dua", "sumber", { ...s, nama: "Khusus kota teratai 2", aktif: false, versi: await versi() }));
    assert.equal(await buku.periksaBayarDana(o, HARI), null, "keputusan penyetuju");
});

test("tanggal transfer yang menentukan, dan uang yang dikembalikan toko sesudah saldo awal menambah dana", { skip }, async () => {
    const s = sumber("Buku belimbing", { principal: "BLK" }), o = await off("BLK", [["DM", 4_000_000, true]]);
    // Ditransfer dan dicatat sebelum saldo awalnya dimasukkan.
    await q(`INSERT INTO off_payment (id, batch_id, payment_no, payment_date, payment_method, created_at, updated_at) VALUES ('byr', $1, 1, $2, 'Transfer', now(), now())`, [o, hari(-10)]);
    await q(`UPDATE off_batch_item SET finance_payment_id = 'byr' WHERE batch_id = $1`, [o]);
    await ok(post("catat", "sumber", s)); await ok(post("catat", "mutasi", masuk(s.id, 10_000_000, { jenis: "saldo_awal", tanggal: hari(-5) })));
    await buku.kaitkanOtomatis(HARI);
    assert.equal((await buka(s.id)).buku.tersedia, 10_000_000);
    const kembali = (id: string, n: number, tanggal: string, status = "Verified") => q(`INSERT INTO off_refund (id, batch_id, refund_no, refund_amount, refund_method, refund_date, status, verified_at, created_at, updated_at) VALUES ($1, $2, 1, $3, 'Transfer', $4, $5, now(), now(), now())`, [id, o, n, tanggal, status]);
    await kembali("k1", 1_000_000, hari(-7)); await kembali("k2", 500_000, hari(-1), "Pending");
    assert.equal((await buka(s.id)).buku.tersedia, 10_000_000, "kembali sebelum saldo awal sudah termasuk, yang belum diperiksa belum dihitung");
    await kembali("k3", 2_000_000, hari(-1));
    const r = await ok(get("lihat", `bagian=rincian&id=${s.id}`));
    assert.equal(r.sumber.buku.tersedia, 12_000_000);
    assert.deepEqual(r.buku.filter((x: J) => x.kaitan).map((x: J) => [x.macam, x.nilai, x.tahap, x.tanggal]).sort(), [["Dikembalikan toko", 2_000_000, "tercatat", hari(-1)], ["OFF Program dibayar", -3_000_000, "abai", hari(-10)]]);
});

test("tanggal transfer yang diisi mundur tidak membuat dana tampak utuh", { skip }, async () => {
    const s = sumber("Buku jambu", { principal: "JMB" }), a = await off("JMB", [["DM", 10_000_000]]), b = await off("JMB", [["DM", 10_000_000]]);
    await ok(post("catat", "sumber", s)); const awal = masuk(s.id, 10_000_000, { jenis: "saldo_awal", tanggal: HARI }); await ok(post("catat", "mutasi", awal));
    await buku.kaitkanOtomatis(HARI);
    assert.match(await buku.periksaBayarDana(b, HARI) ?? "", /kurang Rp 10\.000\.000/);
    await q(`INSERT INTO off_payment (id, batch_id, payment_no, payment_date, payment_method, created_at, updated_at) VALUES ('mundur', $1, 1, $2, 'Transfer', now(), now())`, [a, hari(-1)]);
    await q(`UPDATE off_batch_item SET finance_payment_id = 'mundur', finance_payment_status = 'paid', finance_paid_amount = nominal, finance_paid_at = $2 WHERE batch_id = $1`, [a, new Date(Date.now() + 60_000).toISOString().slice(0, 23)]);
    assert.equal((await buka(s.id)).buku.tersedia, -10_000_000, "yang dibayar tetap memotong, yang dicadangkan tetap kurang");
    assert.match(await buku.periksaBayarDana(b, HARI) ?? "", /kurang Rp 10\.000\.000/);
    const r = (await ok(get("lihat", `bagian=rincian&id=${s.id}`))).buku.find((x: J) => x.macam === "OFF Program dibayar");
    assert.deepEqual([r.nilai, r.tahap, /baru dicatat sesudahnya, jadi tetap memotong/.test(r.ket)], [-10_000_000, "tercatat", true]);
    // Memasukkan ulang saldo awal, melepas, atau memindahkan yang sudah dibayar tidak mengembalikan dananya.
    await ok(post("catat", "batal_mutasi", { id: awal.id, alasan: "Salah ketik" })); await ok(post("catat", "mutasi", { ...awal, id: randomUUID() }));
    assert.equal((await buka(s.id)).buku.tersedia, -10_000_000, "saldo awal yang dimasukkan ulang");
    const lain = sumber("Buku jambu 2", { principal: "JMB" }), k = r.kaitan;
    await ok(post("catat", "sumber", lain)); await ok(post("catat", "mutasi", masuk(lain.id, 1, { jenis: "saldo_awal", tanggal: HARI })));
    for (const ke of [null, lain.id]) await tolak(post("catat", "pilih_sumber", { jenis: "off", rujukan: a, kaitanId: k.id, sumberId: ke }), 403, /sudah dibayar.*hanya bisa diganti penyetuju/);
    assert.deepEqual((await ok(get("catat", "bagian=dokumen&jenis=off&belum=0&principal=JMB"))).rows.map((x: Obj) => [x.rujukan === a, x.terkunci]).sort(), [[false, false], [true, true]]);
    assert.match(await buku.periksaBayarDana(b, HARI) ?? "", /kurang Rp 10\.000\.000/);
    await ok(post("setuju", "pilih_sumber", { jenis: "off", rujukan: a, kaitanId: k.id, sumberId: lain.id }));
    await q(`UPDATE off_payment SET payment_date = '2026-99-99' WHERE id = 'mundur'`);
    assert.deepEqual([(await buka(s.id)).buku.tersedia, (await buka(lain.id)).buku.tersedia], [0, -9_999_999], "dipindah penyetuju; tanggal yang tidak ada di kalender memakai waktu dicatat");
});

test("uang yang kembali seluruhnya tidak hilang, dan pengajuan yang masih draf ikut menjaga bukunya", { skip }, async () => {
    const s = sumber("Buku salak", { principal: "SLK" }), o = await off("SLK", [["DM", 4_000_000, true]]);
    await q(`INSERT INTO off_payment (id, batch_id, payment_no, payment_date, payment_method, created_at, updated_at) VALUES ('penuh', $1, 1, $2, 'Transfer', now(), now())`, [o, hari(-10)]);
    await q(`UPDATE off_batch_item SET finance_payment_id = 'penuh' WHERE batch_id = $1`, [o]);
    await ok(post("catat", "sumber", s)); await ok(post("catat", "mutasi", masuk(s.id, 10_000_000, { jenis: "saldo_awal", tanggal: hari(-5) })));
    await q(`INSERT INTO off_refund (id, batch_id, refund_no, refund_amount, refund_method, refund_date, status, verified_at, created_at, updated_at) VALUES ('kpenuh', $1, 1, 4000000, 'Transfer', $2, 'Verified', now(), now(), now())`, [o, hari(-1)]);
    assert.deepEqual((await ok(get("lihat", "bagian=dokumen&jenis=off&belum=1&principal=SLK"))).rows.map((x: Obj) => [x.rujukan, x.keadaan]), [[o, "Dikembalikan toko"]]);
    await buku.kaitkanOtomatis(HARI);
    assert.equal((await buka(s.id)).buku.tersedia, 14_000_000);
    const draf = await off("SLK", [["DM", 1_000_000]], { status: "Draft", sm_status: "Pending", claim_status: "Pending", om_status: "Pending" }), tutup = async () => ({ ...s, aktif: false, versi: (await buka(s.id)).versi });
    await tolak(post("catat", "sumber", await tutup()), 409, /1 pengajuan bisa dibayar tanpa sumber dana/);
    await q(`UPDATE off_batch SET status = 'Cancelled' WHERE id = $1`, [draf]);
    await ok(post("catat", "sumber", await tutup()));
});

test("Q245: pemindahan perlu ketentuan, dana yang cukup, dan persetujuan orang lain", { skip }, async () => {
    const dari = sumber("Boleh pindah", { bolehPindah: true, ketentuan: "Surat pasal 3", program: "SEWA" }), ke = sumber("Tujuan", { program: "PAMERAN" });
    for (const x of [dari, ke]) await ok(post("dua", "sumber", x));
    await ok(post("dua", "mutasi", masuk(dari.id, 10_000_000)));
    const minta = (x: object = {}) => ({ id: randomUUID(), dariId: dari.id, keId: ke.id, nilai: 4_000_000, alasan: "Program sewa selesai", bukti: "EMAIL/9", ...x });
    await tolak(post("dua", "minta_pindah", minta({ dariId: ke.id, keId: dari.id, nilai: 1 })), 409, /tidak membolehkan/);
    await tolak(post("dua", "minta_pindah", minta({ nilai: 10_000_001 })), 409, /hanya Rp 10\.000\.000/);
    const m = minta();
    await ok(post("dua", "minta_pindah", m));
    await tolak(post("dua", "putus_pindah", { id: m.id, putusan: "disetujui" }), 403, /orang lain/);
    await tolak(post("catat", "putus_pindah", { id: m.id, putusan: "disetujui" }), 403, /./);
    await ok(post("setuju", "putus_pindah", { id: m.id, putusan: "disetujui" }));
    const p = (await ok(get("lihat", "bagian=pindah"))).rows[0];
    assert.deepEqual(p.saldo, { dariSebelum: 10_000_000, dariSesudah: 6_000_000, keSebelum: 0, keSesudah: 4_000_000 });
    assert.deepEqual([(await buka(dari.id)).buku.tersedia, (await buka(ke.id)).buku.tersedia], [6_000_000, 4_000_000]);
    await tolak(post("setuju", "putus_pindah", { id: m.id, putusan: "ditolak", catatan: "terlambat" }), 409, /sudah diputuskan/);
});

test("Accurate: hanya dokumen berpotongan yang dibuka, bacaan gagal membiarkan yang lama, kwitansi tidak memotong dua kali", { skip }, async () => {
    const t = hari(-3), potong = (akun: string, amount: number, discountNotes = "") => ({ account: { no: akun }, amount, discountNotes }), faktur = (no: string, dpp: [string, number][]) => q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, total_amount, cabang_faktur, raw_data) VALUES ($1, $2, $3, 'C-1', 1, 'DIVISI A', to_jsonb($4::text))`, [++nomor, no, dmy(t), JSON.stringify({ detailItem: dpp.map(([itemNo, dppAmount]) => ({ item: { no: itemNo }, dppAmount })) })]);
    await faktur("INV-1", [["K90001", 700_000], ["M90001", 200_000]]); await faktur("INV-2", [["K90001", 100_000]]);
    isiAccurate.set("sales-receipt", [
        { id: 11, number: "110106.11", transDate: dmy(t), totalDiscount: 500_000, customer: { name: "TOKO SATU" }, description: "KWT 5", detailInvoice: [{ invoice: { number: "INV-1" }, detailDiscount: [potong("110512", 450_000, "KWITANSI DISPLAY"), potong("600136", 50_000)] }] },
        { id: 12, number: "110106.12", transDate: dmy(t), totalDiscount: 40, customer: { name: "TOKO DUA" }, detailInvoice: [] },
        { id: 13, number: "110106.13", transDate: dmy(t), totalDiscount: 300_000, customer: { name: "TOKO TIGA" }, detailInvoice: [{ invoice: { number: "INV-2" }, detailDiscount: [potong("110512", 300_000)] }] }]);
    dibuka = [];
    assert.equal(await cermin.bacaToko(creds, t), 2);
    assert.deepEqual(dibuka.sort(), ["11", "13"], "potongan kecil tidak dibuka");
    assert.deepEqual(await q(`SELECT nomor, principal, akun, nilai::float8 AS nilai, faktur FROM dana_baris WHERE jenis = 'toko' ORDER BY nomor`), [{ nomor: "110106.11", principal: "KNR", akun: "110512", nilai: 450_000, faktur: "INV-1" }, { nomor: "110106.13", principal: "KNR", akun: "110512", nilai: 300_000, faktur: "INV-2" }]);
    gagalAccurate = true;
    await assert.rejects(cermin.bacaToko(creds, t));
    gagalAccurate = false;
    assert.equal((await q(`SELECT count(*)::int AS n FROM dana_baris`))[0].n, 2);
    // Kwitansi faktur yang sudah dipotong lewat pengajuan OFF Program adalah uang yang sama.
    const batch = await off("KNR", [["DM", 300_000, true]]);
    await q(`INSERT INTO off_potong_tagihan (id, batch_id, item_id, payment_id, invoice_no, amount, created_at) VALUES ('pt', $1, 'x', 'y', ' inv-2', 300000, now())`, [batch]);
    const d = await ok(get("lihat", "bagian=dokumen&jenis=toko&belum=0")), satu = d.rows.find((x: Obj) => x.nomor === "110106.11"), dua = d.rows.find((x: Obj) => x.nomor === "110106.13");
    assert.match(dua.sudahDi, /^OFF\//);
    // Nilainya berbeda: bisa promo lain di faktur yang sama, jadi petugas diberi tahu dan boleh memilih.
    await q(`UPDATE off_potong_tagihan SET amount = 120000 WHERE id = 'pt'`);
    const beda = (await ok(get("lihat", "bagian=dokumen&jenis=toko&belum=0"))).rows.find((x: Obj) => x.nomor === "110106.13");
    assert.deepEqual([beda.sudahDi, /Faktur ini juga dipotong lewat pengajuan OFF\/\d+, pastikan bukan uang yang sama/.test(beda.ket)], ["", true]);
    // Satu potongan yang ditulis dalam beberapa kwitansi dikenali dari jumlahnya.
    const [pecah] = await q(`INSERT INTO dana_baris (jenis, dokumen_id, urut, nomor, tanggal, pihak, faktur, akun, nilai, ket, principal, dibaca_pada) SELECT jenis, 990, 1, 'PECAH', tanggal, pihak, faktur, akun, 77000, ket, principal, dibaca_pada FROM dana_baris WHERE nomor = '110106.13' LIMIT 1 RETURNING nilai::float8 AS nilai`);
    await q(`UPDATE off_potong_tagihan SET amount = $1 WHERE id = 'pt'`, [beda.nilai + pecah.nilai]);
    assert.deepEqual((await ok(get("lihat", "bagian=dokumen&jenis=toko&belum=0"))).rows.filter((x: Obj) => ["110106.13", "PECAH"].includes(x.nomor)).map((x: Obj) => /^OFF\//.test(x.sudahDi)), [true, true]);
    await q(`DELETE FROM dana_baris WHERE nomor = 'PECAH'`);
    await q(`UPDATE off_potong_tagihan SET amount = 300000 WHERE id = 'pt'`);
    await tolak(post("catat", "pilih_sumber", { jenis: "toko", rujukan: dua.rujukan, sumberId: UTAMA.id }), 409, /sudah memotong dana/);
    const sebelum = (await buka(UTAMA.id)).buku.tersedia;
    await ok(post("catat", "pilih_sumber", { jenis: "toko", rujukan: satu.rujukan, sumberId: UTAMA.id }));
    assert.equal((await buka(UTAMA.id)).buku.tersedia, sebelum - 450_000);
    // Kwitansi yang sudah dipilih sumbernya, lalu fakturnya baru dicatat Potong Tagihan: uangnya satu, jadi hanya dihitung sekali. Data contoh tidak ikut menentukan.
    const potongan = (batchId: string, id: string) => q(`INSERT INTO off_potong_tagihan (id, batch_id, item_id, payment_id, invoice_no, amount, created_at) VALUES ($2, $1, 'x', 'y', 'INV-1', 450000, now())`, [batchId, id]);
    await potongan(await off("KNR", [["CL", 450_000, true]], { created_by: "dummy-spv" }), "pc");
    assert.equal((await buka(UTAMA.id)).buku.tersedia, sebelum - 450_000);
    await potongan(await off("KNR", [["CL", 450_000, true]]), "pn");
    assert.equal((await buka(UTAMA.id)).buku.tersedia, sebelum);
    assert.match((await ok(get("lihat", `bagian=rincian&id=${UTAMA.id}`))).buku.find((x: J) => x.tahap === "abai").ket, /Sudah memotong dana lewat pengajuan OFF\//);
    // Pembayaran pemasok: nama pemasoknya dikenali, yang dihapus di Accurate ikut hilang.
    await q(`INSERT INTO kas_bayar (id, nomor, tanggal, akun, nilai, pemasok, dibaca_pada) VALUES (71, 'PP.71', $1, '110106', 9000000, 'PT PRINCIPAL KENARI', now()), (72, 'PP.72', $1, '110106', 1000000, 'PT TIDAK DIKENAL', now())`, [t]);
    const bayar = (id: number, nama: string, amount: number) => ({ id, number: `PP.${id}`, transDate: dmy(t), vendor: { name: nama }, description: "KLAIM OKT", detailInvoice: [{ invoice: { number: `LPB-${id}` }, detailDiscount: [potong("110507", amount), potong("710005", 25_000)] }] });
    isiAccurate.set("purchase-payment", [bayar(71, "PT PRINCIPAL KENARI", 2_000_000), bayar(72, "PT TIDAK DIKENAL", 500_000)]);
    assert.equal(await cermin.bacaBeli(creds, HARI, 40), 2);
    assert.equal(await cermin.bacaBeli(creds, HARI, 40), 0, "yang tidak berubah tidak dibuka lagi");
    assert.deepEqual((await q(`SELECT principal, sum(nilai)::float8 AS n FROM dana_baris WHERE jenis = 'beli' GROUP BY 1 ORDER BY 1`)), [{ principal: "", n: 525_000 }, { principal: "KNR", n: 2_025_000 }]);
    await q(`DELETE FROM kas_bayar WHERE id = 72`);
    await cermin.bacaBeli(creds, HARI, 40);
    assert.equal((await q(`SELECT count(*)::int AS n FROM dana_baris WHERE dokumen_id = 72`))[0].n, 0);
    const k = (await ok(get("lihat", "bagian=ringkas"))).klaim;
    assert.equal(k.lengkap, false); assert.equal(k.hari, 1, "hanya tanggal yang sudah dibaca yang dihitung");
});

test("Accurate: satu dokumen yang gagal tidak menahan yang lain, tidak menghapus salinannya, dan dicoba lagi belakangan", { skip }, async () => {
    const t = hari(-4), toko = (id: number, amount: number) => ({ id, number: `110106.${id}`, transDate: dmy(t), totalDiscount: amount, customer: { name: "TOKO" }, detailInvoice: [{ invoice: { number: "INV-2" }, detailDiscount: [{ account: { no: "110512" }, amount }] }] });
    const isi = () => q(`SELECT dokumen_id::int AS id, nilai::float8 AS nilai FROM dana_baris WHERE jenis = 'toko' AND tanggal = $1 ORDER BY 1`, [t]), selesai = async () => (await q(`SELECT 1 FROM dana_baca WHERE jenis = 'toko' AND kunci = $1`, [t])).length;
    await q(`INSERT INTO dana_baris (jenis, dokumen_id, urut, nomor, tanggal, pihak, faktur, akun, nilai, ket, principal, dibaca_pada) VALUES ('toko', 22, 1, '110106.22', $1, 'TOKO', 'INV-2', '110512', 700, '', 'KNR', now()), ('toko', 23, 1, '110106.23', $1, 'TOKO', 'INV-2', '110512', 900, '', 'KNR', now())`, [t]);
    isiAccurate.set("sales-receipt", [toko(21, 5_000), toko(22, 6_000)]); gagalDokumen.add("22");
    await assert.rejects(cermin.bacaToko(creds, t), /1 dari 2 pelunasan belum terbaca/);
    assert.deepEqual([await isi(), await selesai()], [[{ id: 21, nilai: 5_000 }, { id: 22, nilai: 700 }], 0], "yang terbaca tersimpan, yang gagal tetap memakai salinan lama, yang sudah dihapus di Accurate hilang, harinya belum selesai");
    assert.deepEqual([(await cermin.hariToko(HARI, 500)).includes(t), (await cermin.hariToko(HARI, 500, new Date(Date.now() + 3_600_000))).includes(t)], [false, true]);
    gagalDokumen.clear();
    assert.equal(await cermin.bacaToko(creds, t), 2);
    assert.deepEqual([await isi(), await selesai()], [[{ id: 21, nilai: 5_000 }, { id: 22, nilai: 6_000 }], 1]);
    await q(`INSERT INTO kas_bayar (id, nomor, tanggal, akun, nilai, pemasok, dibaca_pada) VALUES (81, 'PP.81', $1, '110106', 100, 'PT PRINCIPAL KENARI', now()), (82, 'PP.82', $1, '110106', 100, 'PT PRINCIPAL KENARI', now())`, [t]);
    const bayar = (id: number) => ({ id, number: `PP.${id}`, transDate: dmy(t), vendor: { name: "PT PRINCIPAL KENARI" }, detailInvoice: [{ invoice: { number: "L" }, detailDiscount: [{ account: { no: "110507" }, amount: 10 }] }] });
    isiAccurate.set("purchase-payment", [81, 82].map(bayar));
    gagalDokumen.add("82");
    await assert.rejects(cermin.bacaBeli(creds, HARI, 40), /1 dari 2 pembayaran pemasok/);
    assert.deepEqual(await q(`SELECT kunci FROM dana_baca WHERE jenis = 'beli' AND kunci IN ('81', '82')`), [{ kunci: "81" }]);
    assert.equal(await cermin.bacaBeli(creds, HARI, 40), 0, "yang baru gagal menunggu gilirannya");
    // Accuratenya yang terganggu: berhenti sesudah beberapa kegagalan berturut-turut, dan yang belum dibuka tidak dicatat sudah dibaca.
    const ids = Array.from({ length: 30 }, (_, i) => 100 + i);
    for (const id of ids) { gagalDokumen.add(String(id)); await q(`INSERT INTO kas_bayar (id, nomor, tanggal, akun, nilai, pemasok, dibaca_pada) VALUES ($1, $3, $2, '110106', 100, 'PT PRINCIPAL KENARI', now())`, [id, t, `PP.${id}`]); }
    dibuka = [];
    await assert.rejects(cermin.bacaBeli(creds, HARI, 40), /30 dari 30 pembayaran pemasok/);
    assert.ok(new Set(dibuka).size < 12, `${new Set(dibuka).size} dokumen dicoba`);
    assert.equal((await q(`SELECT count(*)::int AS n FROM dana_baca WHERE jenis = 'beli' AND kunci::int >= 100`))[0].n, 0);
    // Sudah pulih: yang belum sempat dicoba langsung dibaca, yang tadi gagal menunggu gilirannya.
    const dicoba = new Set(dibuka).size;
    gagalDokumen.clear(); isiAccurate.set("purchase-payment", ids.map((id) => bayar(id)));
    assert.equal(await cermin.bacaBeli(creds, HARI, 40), 30 - dicoba);
    await q(`DELETE FROM kas_bayar WHERE id >= 100`);
});

test("Q246: laporan principal dibandingkan dengan buku kita, dan yang dibatalkan tidak tampil", { skip }, async () => {
    const s = sumber("Dana laporan", { program: "UJI LAPORAN" });
    await ok(post("catat", "sumber", s));
    await ok(post("catat", "mutasi", masuk(s.id, 5_000_000, { bukti: "NOTA-10001", tanggal: hari(-20) }))); await ok(post("catat", "mutasi", masuk(s.id, 1_000_000, { bukti: "NOTA-10002", tanggal: hari(-10) })));
    const l = { id: randomUUID(), sumberId: s.id, nama: "saldo.xlsx", saldoAkhir: 5_500_000, baris: [{ tanggal: hari(-20), ket: "Alokasi NOTA-10001", nilai: 5_000_000 }, { tanggal: hari(-8), ket: "Biaya pameran", nilai: -500_000 }] };
    await tolak(post("catat", "laporan", { ...l, baris: [{ tanggal: hari(2), ket: "x", nilai: 1 }] }), 422, /melewati hari ini/);
    await ok(post("catat", "laporan", l));
    const r = (await ok(get("lihat", `bagian=rincian&id=${s.id}`))).laporan[0];
    assert.deepEqual([r.banding.cocok, r.banding.tidakDiKita.length, r.banding.tidakDiPrincipal.length, r.saldoKita], [1, 1, 1, 6_000_000]);
    await ok(post("catat", "batal_laporan", { id: l.id }));
    assert.equal((await ok(get("lihat", `bagian=rincian&id=${s.id}`))).laporan.length, 0);
    assert.ok((await q(`SELECT count(*)::int AS n FROM kontrol_audit_log WHERE entity LIKE 'dana_%'`))[0].n > 20, "semua tindakan tercatat");
});
