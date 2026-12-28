/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) alur toko NKA. SKEMA SEKALI-PAKAI (LIKE public.* + 0074; DROP di akhir), route ASLI, sesi Better Auth dipalsukan.
 * Yang dijaga: transaksi baru terbaca sesudah hubungannya disahkan orang lain (juga di database), petugas terkunci di divisinya, temuan beres hanya sesudah dicek ulang, listing dipantau dari faktur, dan kirim ulang tidak menggandakan. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import type { BarisAkun, Titik, Urusan, ButirCek, Peluang, FakturNka, Kerja } from "./db";

const PG_URL = process.env.AM040_DATABASE_URL ?? "";
const skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const skema = `uji_nka_${randomUUID().slice(0, 8)}`;
const TABEL = ["user", "user_group", "group_permission", "branch", "accurate_employee", "sales_profile", "jks_master", "pengganti_kunjungan", "kontrol_audit_log", "customer", "item", "sales_invoice", "sales_return", "stok_so", "kirim_nota", "omzet_barang_hari", "omzet_hari_status", "cek_outlet_kunjungan"];
type J = { kode: number; error?: string; rows: (BarisAkun & Peluang & FakturNka)[]; akun: BarisAkun; titik: Titik[]; urusan: Urusan[]; cek: ButirCek[]; kerja: Kerja[]; belum: number; siap: boolean; pj: { id: string }[]; kodeBelum: { kode: string }[]; principal: string[]; riwayat: { aksi: string }[] };
let admin: Pool, pool: Pool, rute: typeof import("../../app/api/nka/route.ts"), foto: typeof import("../../app/api/nka/foto/route.ts");
let sesi: { id: string; name: string; role: string } | null = null;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date());
const hari = (n: number) => { const d = new Date(`${HARI}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dmy = (t: string) => t.split("-").reverse().join("/");
const sebagai = (id: string | null) => { sesi = id ? { id, name: id.toUpperCase(), role: "staff" } : null; };
const bungkus = async (r: Response): Promise<J> => ({ ...await r.json(), kode: r.status });
const get = async (id: string | null, kueri = "") => { sebagai(id); return bungkus(await rute.GET(new Request(`http://app.test/api/nka${kueri}`))); };
const post = async (id: string | null, b: object) => { sebagai(id); return bungkus(await rute.POST(new Request("http://app.test/api/nka", { method: "POST", body: JSON.stringify(b) }))); };
const ok = async (p: Promise<J>) => { const r = await p; assert.equal(r.kode, 200, r.error); return r; };
const AKUN = randomUUID(), LAIN1 = randomUUID(), LAIN2 = randomUUID(), GUDANG = randomUUID(), OUT1 = randomUUID(), OUT2 = randomUUID(), TOKO = randomUUID();
const url = (n: number) => `/api/uploads/form-kontrol/uji-${n}.jpg`;
const isi = (display = "sesuai", harga = "sesuai") => ["ketersediaan", "display", "harga", "promo"].map((butir) => { const hasil = butir === "display" ? display : butir === "harga" ? harga : "sesuai"; return { butir, hasil, catatan: hasil === "sesuai" ? "" : "Rak kosong", fotoUrl: ["display", "promo"].includes(butir) && hasil !== "tidak_dicek" ? url(1) : null }; });
const cek = (oleh: string, titikId: string, x: object = {}) => post(oleh, { cek: { id: randomUUID(), titikId, principal: "DIVISI A", isi: isi(), lat: -5.1, lng: 119.4, accuracy: 10, ...x } });
const temuan = (r: J) => r.cek.filter((c) => c.hasil === "perlu_tindakan").map((c) => c.butir);

before(async () => {
    if (!PG_URL) return;
    admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
        for (const { k } of (await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL AND column_name NOT IN (SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = ($1 || '."' || $2 || '"')::regclass AND i.indisprimary)`, [skema, t])).rows) await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`);
    }
    const w = new URL(PG_URL); w.searchParams.set("options", `-c search_path=${skema}`);
    pool = new Pool({ connectionString: w.toString(), max: 3 });
    const ddl = await readFile(new URL("../../db/migrations/0074_nka.sql", import.meta.url), "utf8");
    const { migrations } = await import(new URL("../../scripts/migrate-pg.mjs", import.meta.url).href) as { migrations: { nama: string; sudahAda: string; sql: string }[] }, m = migrations.find((x) => x.nama === "nka")!;
    await pool.query(ddl); await pool.query(ddl); // idempoten
    assert.equal((await pool.query(m.sudahAda)).rowCount, 1);
    const rapi = (s: string) => s.slice(s.indexOf("SET lock_timeout")).replace(/\s+/g, " ").trim();
    assert.equal(rapi(m.sql), rapi(ddl), "entri migrate-pg sama dengan berkas 0074");
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'DIVISI A', false, false), (2, 'DIVISI B', false, false)`);
    await q(`INSERT INTO accurate_employee (id, number, name, salesman, suspended, branch_id) VALUES (1, 'S-A', 'SALES A', true, false, 1)`);
    await q(`INSERT INTO sales_profile (id, user_id, sales_code, sales_name, accurate_linked) VALUES ('p1', 'petugas', 'S-A', 'SALES A', true)`);
    for (const [id, ...izin] of [["spv", "nka.kelola"], ["dua", "nka.kelola", "nka.sahkan"], ["sm", "nka.sahkan"], ["petugas", "nka.cek"], ["lain", "order.view"]]) {
        await q(`INSERT INTO "user" (id, name, email, role) VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff')`, [id]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [id]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [id, k]);
    }
    const pelanggan: [string, string, number, string][] = [["C-G01-A", "GUDANG CONTOH", 1, "NKA"], ["C-G01-B", "GUDANG CONTOH", 2, "NKA"], ["C-T02-A", "TOKO LANGSUNG", 1, "NKA"], ["C-X03-A", "WARUNG", 1, "GT"], ["C-E04-A", "JARINGAN EMPAT", 1, "NKA"], ["C-F05-A", "JARINGAN LIMA", 1, "NKA"]];
    for (const [i, [no, nama, cab, kat]] of pelanggan.entries()) await q(`INSERT INTO customer (id, "customerNo", name, branch_id, category_name, suspended) VALUES ($1, $2, $3, $4, $5, false)`, [i + 1, no, nama, cab, kat]);
    await q(`INSERT INTO customer (id, "customerNo", name, branch_id, category_name, suspended) VALUES (99, 'C-G01-A', 'GUDANG CONTOH LAMA', 1, 'NKA', true)`); // nomor kembar: fakturnya tetap dihitung sekali
    for (const [i, [no, nama, cab]] of ([["B-1", "BARANG SATU", 1], ["B-2", "BARANG DUA", 1], ["B-3", "BARANG TIGA", 2]] as const).entries()) await q(`INSERT INTO item (id, no, name, branch_id, suspended, quantity) VALUES ($1, $2, $3, $4, false, 10)`, [i + 1, no, nama, cab]);
    const jual: [string, string, string, string, number][] = [["C-G01-A", "B-1", "DIVISI A", hari(-1), 100], ["C-G01-B", "B-3", "DIVISI B", hari(-2), 50], ["C-E04-A", "B-2", "DIVISI A", hari(-5), 70], ["C-F05-A", "B-2", "DIVISI A", hari(-6), 60], ["C-E04-A", "B-1", "DIVISI A", hari(-5), 10], ["C-F05-A", "B-1", "DIVISI A", hari(-5), 10]];
    for (const [c, b, cab, t, dpp] of jual) await q(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ($1, $2, 1, $3, $4, $5, 1, 1)`, [t, cab, c, b, dpp]);
    await q(`INSERT INTO omzet_hari_status (tanggal, faktur, tanpa_rincian, sidik, dihitung_pada) VALUES ($1, 1, 0, 'x', now())`, [hari(-60)]);
    await q(`INSERT INTO sales_invoice (id, number, trans_date, customer_no, total_amount, cabang_faktur, raw_data) VALUES (1, 'INV-1', $1, 'C-G01-A', 111, 'DIVISI A', '{"description":"PO CONTOH 1"}'), (2, 'INV-2', $1, 'C-G01-B', 222, NULL, to_jsonb('{"description":"PO CONTOH 2"}'::text)), (3, 'RJN-3', $1, 'C-G01-A', 5, 'DIVISI A', NULL)`, [dmy(HARI)]);
    await q(`INSERT INTO sales_return (id, number, trans_date, customer_no, total_amount) VALUES (1, 'RJN/2612/ZZ001', $1, 'C-G01-A', 9)`, [dmy(HARI)]);
    await q(`INSERT INTO stok_so (so_id, baris_id, so_no, tanggal, customer_no, item_no, sisa) VALUES (1, 1, 'SO-1', $1, 'C-G01-A', 'B-1', 3), (1, 2, 'SO-1', $1, 'C-G01-A', 'B-2', 2), (2, 3, 'SO-2', $1, 'C-G01-B', 'B-3', 1)`, [hari(-3)]);
    await q(`INSERT INTO cek_outlet_kunjungan (id, sales_code, cust_code, principle, tanggal, isi, dibuat_oleh, diperbarui_pada) VALUES ('k1', 'S-A', 'C-T02', 'Divisi A', $1, $2, 'petugas', now())`, [hari(-1), JSON.stringify(isi("perlu_tindakan"))]);
    Object.assign(process.env, { DATABASE_URL: w.toString(), NODE_ENV: "development" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    rute = await import("../../app/api/nka/route.ts"); foto = await import("../../app/api/nka/foto/route.ts");
});
after(async () => { if (!PG_URL) return; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.end(); });
const sahkan = async (oleh: string, titikId: string, jenis = "kode") => post(oleh, { hubungan: { ids: (await q(`SELECT id FROM nka_hubungan WHERE titik_id = $1 AND jenis = $2 AND status = 'menunggu'`, [titikId, jenis])).map((x) => x.id), aksi: "sahkan" } });

test("yang tidak berizin ditolak; hanya pengelola yang mengatur; kode di luar NKA tidak bisa dihubungkan", { skip }, async () => {
    assert.equal((await get(null)).kode, 401); assert.equal((await get("lain")).kode, 403);
    for (const o of ["sm", "petugas"]) assert.equal((await post(o, { akun: { id: AKUN, nama: "JARINGAN SATU", pjId: "spv" } })).kode, 403, o);
    assert.equal((await post("spv", { akun: { id: AKUN, nama: "JARINGAN SATU", pjId: "petugas" } })).kode, 400, "penanggung jawab harus pengelola");
    for (const [id, nama] of [[AKUN, "Jaringan Satu"], [AKUN, "Jaringan Satu"], [LAIN1, "Jaringan Empat"], [LAIN2, "Jaringan Lima"]]) await ok(post("spv", { akun: { id, nama, pjId: "spv" } }));
    assert.equal((await post("spv", { akun: { id: randomUUID(), nama: "jaringan  satu", pjId: "spv" } })).kode, 409);
    const daftar = await ok(get("spv")); assert.equal(daftar.rows.length, 3); assert.equal(daftar.belum, 4, "kode dihitung sekali walau punya dua divisi");
    const titik = (kodeToko: string, id = GUDANG) => ({ titik: { akunId: AKUN, jenis: "gudang", kodeToko, titik: [{ id, nama: "Gudang Contoh", alamat: "Jalan Contoh" }] } });
    for (const k of ["C-X03", "C-99", "C-G01-A"]) assert.equal((await post("spv", titik(k))).kode, 409, k);
    assert.equal((await q(`SELECT 1 FROM nka_titik`)).length, 0, "titik tidak tersimpan bila kodenya ditolak");
    await ok(post("spv", titik("c-g01"))); await ok(post("spv", titik("c-g01")));
    assert.equal((await q(`SELECT 1 FROM nka_hubungan`)).length, 1, "kirim ulang tidak menggandakan");
    assert.equal((await post("spv", titik("c-g01", randomUUID()))).kode, 409);
    assert.equal((await post("spv", titik("C-E04"))).kode, 409, "kirim ulang dengan kode lain tidak dijawab tersimpan"); assert.equal((await q(`SELECT kode_toko FROM nka_hubungan`))[0].kode_toko, "C-G01");
    // Isian lama tidak menimpa perubahan orang lain.
    const semula = { nama: "JARINGAN LIMA", pjId: "spv" }; await ok(post("dua", { akun: { id: LAIN2, nama: "Jaringan Lima", pjId: "dua", semula } })); await ok(post("dua", { akun: { id: LAIN2, nama: "Jaringan Lima", pjId: "dua", semula } }));
    assert.equal((await post("spv", { akun: { id: LAIN2, nama: "Jaringan Lima Baru", pjId: "spv", semula } })).kode, 409); assert.deepEqual((await q(`SELECT nama, pj_id FROM nka_akun WHERE id = $1`, [LAIN2]))[0], { nama: "JARINGAN LIMA", pj_id: "dua" });
});

test("transaksi baru terbaca sesudah hubungannya disahkan orang lain, dan petugas hanya melihat divisinya", { skip }, async () => {
    let r = await ok(get("spv", `?akun=${AKUN}`)); assert.equal(r.titik[0].beli, null); assert.equal(r.titik[0].kode?.status, "menunggu"); assert.equal(r.akun.hubunganMenunggu, 1);
    assert.deepEqual((await ok(get("spv", `?faktur=${GUDANG}`))).rows, []);
    assert.equal((await sahkan("spv", GUDANG)).kode, 403);
    const [h] = await q(`SELECT id FROM nka_hubungan`);
    await assert.rejects(q(`UPDATE nka_hubungan SET status = 'sah', diputus_id = 'spv', diputus_nama = 'SPV', diputus_pada = now() WHERE id = $1`, [h.id]), /nka_hubungan_putus/);
    await ok(sahkan("sm", GUDANG)); assert.equal((await post("sm", { hubungan: { ids: [h.id], aksi: "sahkan" } })).kode, 409);
    r = await ok(get("spv", `?akun=${AKUN}`)); const b = r.titik[0].beli!;
    assert.deepEqual([b.faktur, b.nilai, b.retur, b.nilaiRetur, b.so, b.soDari, b.terakhir], [2, 333, 1, 9, 2, hari(-3), hari(-1)]);
    assert.deepEqual((await ok(get("spv", `?faktur=${GUDANG}`))).rows.map((f) => [f.nomor, f.principal, f.keterangan]), [["INV-2", "DIVISI B", "PO CONTOH 2"], ["INV-1", "DIVISI A", "PO CONTOH 1"]]);
    const p = (await ok(get("petugas", `?akun=${AKUN}`))).titik[0].beli!; assert.deepEqual([p.faktur, p.nilai, p.retur, p.so], [1, 111, 0, 1], "retur tanpa seri divisi tidak ditebak");
    assert.deepEqual((await ok(get("petugas", `?faktur=${GUDANG}`))).rows.map((f) => f.nomor), ["INV-1"]);
    // Yang disahkan adalah kecocokan namanya: alamat boleh diperbaiki, nama baru diperiksa orang lain lagi.
    const ganti = (nama: string, alamat: string, semula: object) => post("dua", { ubahTitik: { id: GUDANG, nama, alamat, semula } }), kini = async () => { const t = (await ok(get("spv", `?akun=${AKUN}`))).titik[0]; return [t.nama, t.kode?.status, t.beli?.faktur ?? null]; };
    await ok(ganti("Gudang Contoh", "Jalan Baru", { nama: "GUDANG CONTOH", alamat: "Jalan Contoh" })); assert.deepEqual(await kini(), ["GUDANG CONTOH", "sah", 2]);
    assert.equal((await ganti("Gudang Lain", "Jalan Contoh", { nama: "GUDANG CONTOH", alamat: "Jalan Contoh" })).kode, 409);
    await ok(ganti("Gudang Lain", "Jalan Baru", { nama: "GUDANG CONTOH", alamat: "Jalan Baru" })); assert.deepEqual(await kini(), ["GUDANG LAIN", "menunggu", null]);
    assert.equal((await sahkan("dua", GUDANG)).kode, 403, "yang mengganti nama tidak mengesahkannya sendiri"); await ok(sahkan("sm", GUDANG)); assert.deepEqual(await kini(), ["GUDANG LAIN", "sah", 2]);
    // Penghubungnya tetap tercatat sesudah orang lain mengganti nama, jadi ia tidak bisa mengesahkan pilihannya sendiri.
    const T = randomUUID(); await ok(post("dua", { titik: { akunId: LAIN1, jenis: "gudang", kodeToko: "C-E04", titik: [{ id: T, nama: "Gudang Uji" }] } })); await ok(post("spv", { ubahTitik: { id: T, nama: "Gudang Uji Dua", alamat: "", semula: { nama: "GUDANG UJI", alamat: "" } } }));
    assert.equal((await sahkan("dua", T)).kode, 403); const [x] = await q(`SELECT dibuat_id, ganti_id FROM nka_hubungan WHERE titik_id = $1 AND status = 'menunggu'`, [T]); assert.deepEqual(x, { dibuat_id: "dua", ganti_id: "spv" });
    for (const o of ["dua", "spv"]) await assert.rejects(q(`UPDATE nka_hubungan SET status = 'sah', diputus_id = $2, diputus_nama = 'X', diputus_pada = now() WHERE titik_id = $1 AND status = 'menunggu'`, [T, o]), /nka_hubungan_putus/);
    await ok(sahkan("sm", T)); await ok(post("spv", { ubahTitik: { id: T, tutup: true, alasan: "Selesai diuji" } }));
    assert.equal((await post("sm", { hubungan: { ids: Array.from({ length: 1001 }, () => randomUUID()), aksi: "sahkan" } })).kode, 400, "tidak ada yang dipotong diam-diam");
});

test("outlet: gudang pemasok disahkan, temuan beres hanya sesudah dicek ulang, dan cek dari kunjungan ikut terbaca", { skip }, async () => {
    const dua = { titik: { akunId: AKUN, jenis: "outlet", gudangId: GUDANG, titik: [{ id: OUT1, nama: "Outlet Satu" }, { id: OUT2, nama: "Outlet Dua" }] } };
    await ok(post("spv", dua)); assert.equal((await q(`SELECT 1 FROM nka_hubungan WHERE jenis = 'gudang'`)).length, 2); await ok(sahkan("sm", OUT1, "gudang"));
    assert.equal((await ok(get("spv", `?akun=${AKUN}`))).akun.belumCek, 2);
    assert.equal((await cek("spv", OUT1)).kode, 403); assert.equal((await cek("petugas", OUT1, { principal: "DIVISI B" })).kode, 403); assert.equal((await cek("petugas", GUDANG)).kode, 409);
    assert.equal((await cek("petugas", OUT1, { lat: null })).kode, 400); assert.equal((await cek("petugas", OUT1, { isi: isi().map((b) => ({ ...b, fotoUrl: b.fotoUrl && "https://contoh.invalid/a.jpg" })) })).kode, 400);
    const id = randomUUID(); await ok(cek("petugas", OUT1, { id, isi: isi("perlu_tindakan") })); await ok(cek("petugas", OUT1, { id, isi: isi("perlu_tindakan") })); assert.equal((await q(`SELECT 1 FROM nka_cek`)).length, 1);
    assert.equal((await cek("petugas", OUT1, { id, isi: isi("perlu_tindakan", "perlu_tindakan") })).kode, 409, "isi yang sudah diperbaiki tidak dibuang diam-diam");
    let r = await ok(get("spv", `?akun=${AKUN}`)); assert.deepEqual(temuan(r), ["display"]); assert.equal(r.akun.temuan, 1); assert.equal(r.akun.belumCek, 1);
    await ok(cek("petugas", OUT1, { isi: isi("tidak_dicek") })); assert.deepEqual(temuan(await ok(get("spv", `?akun=${AKUN}`))), ["display"], "tidak bisa dicek bukan berarti beres");
    await ok(cek("petugas", OUT1, { isi: isi(), lat: -5.11 })); r = await ok(get("spv", `?akun=${AKUN}`)); assert.deepEqual(temuan(r), []); assert.ok(r.titik.find((t) => t.id === OUT1)!.lompatM! > 1000, "lokasi yang jauh dari cek sebelumnya ditandai");
    // Toko langsung yang ada di jadwal kunjungan: hasil cek Sales terbaca sesudah kodenya disahkan.
    await ok(post("spv", { titik: { akunId: AKUN, jenis: "outlet", kodeToko: "C-T02", titik: [{ id: TOKO, nama: "Toko Langsung" }] } })); assert.equal((await ok(get("spv", `?akun=${AKUN}`))).cek.some((c) => c.titikId === TOKO), false);
    await ok(sahkan("dua", TOKO)); r = await ok(get("spv", `?akun=${AKUN}`)); const t = r.cek.find((c) => c.titikId === TOKO && c.butir === "display")!; assert.deepEqual([t.sumber, t.oleh, t.principal, t.hasil], ["kunjungan", "SALES A", "DIVISI A", "perlu_tindakan"]);
    const kerja = (await ok(get("sm"))).kerja; if (hari(-1).slice(0, 7) === HARI.slice(0, 7)) assert.deepEqual(kerja.map((k) => [k.nama, k.outlet, k.temuan]), [["PETUGAS", 1, 1], ["SALES A", 1, 1]]);
    assert.deepEqual((await ok(get("petugas"))).kerja, []);
    sebagai("petugas"); for (const u of ["sumber=cek&id=x&butir=display", `sumber=cek&id=${id}&butir=harga`]) assert.equal((await foto.GET(new Request(`http://app.test/api/nka/foto?${u}`))).status, 404);
    sebagai("spv"); assert.equal((await foto.POST(new Request("http://app.test/api/nka/foto", { method: "POST", body: new FormData() }))).status, 403);
    // Menutup outlet melepas hubungannya; kodenya bisa dipakai lagi.
    assert.equal((await post("spv", { ubahTitik: { id: TOKO, tutup: true, alasan: "" } })).kode, 400); await ok(post("spv", { ubahTitik: { id: TOKO, tutup: true, alasan: "Toko pindah" } })); assert.equal((await ok(get("spv"))).belum, 3);
    // Gudang ditutup bersamaan dengan outlet dihubungkan: tidak ada hubungan yang tertinggal ke gudang tertutup.
    for (let i = 0; i < 8; i++) {
        const g = randomUUID(), o = randomUUID(); for (const [x, jenis] of [[g, "gudang"], [o, "outlet"]]) await ok(post("spv", { titik: { akunId: LAIN1, jenis, titik: [{ id: x, nama: `Uji ${jenis}` }] } })); // nama titik yang sudah ditutup boleh dipakai lagi
        const tutup = post("spv", { ubahTitik: { id: g, tutup: true, alasan: "Gudang pindah" } }); await new Promise((s) => setTimeout(s, i)); await Promise.all([tutup, post("spv", { hubungkan: { titikId: o, gudangId: g } })]);
        assert.equal((await q(`SELECT 1 FROM nka_hubungan h JOIN nka_titik t ON t.id = h.gudang_id AND NOT t.aktif WHERE h.status IN ('menunggu', 'sah')`)).length, 0, `jeda ${i} ms`);
        await ok(post("spv", { ubahTitik: { id: o, tutup: true, alasan: "Selesai diuji" } }));
    }
    // Ganti nama outlet selagi gudang pemasoknya sedang ditutup: menunggu gudangnya dulu, belum memegang hubungannya, jadi keduanya tidak saling mengunci.
    const c = await pool.connect();
    try {
        await c.query("BEGIN"); await c.query(`SELECT 1 FROM nka_titik WHERE id = $1 FOR UPDATE`, [GUDANG]);
        const ganti = post("spv", { ubahTitik: { id: OUT1, nama: "Outlet Satu Baru", alamat: "", semula: { nama: "OUTLET SATU", alamat: "" } } }); await new Promise((s) => setTimeout(s, 400));
        assert.equal((await c.query(`SELECT 1 FROM nka_hubungan WHERE titik_id = $1 AND status IN ('menunggu', 'sah') FOR UPDATE NOWAIT`, [OUT1])).rowCount, 1);
        await c.query("ROLLBACK"); await ok(ganti);
    } finally { c.release(); }
});

test("listing: peluang dari jaringan lain, hasil berdokumen, dipantau dari faktur, dan tidak menimpa perubahan orang lain", { skip }, async () => {
    for (const [akunId, kodeToko, nama] of [[LAIN1, "C-E04", "Gudang Empat"], [LAIN2, "C-F05", "Gudang Lima"]]) { const id = randomUUID(); await ok(post("spv", { titik: { akunId, jenis: "gudang", kodeToko, titik: [{ id, nama }] } })); await ok(sahkan("sm", id)); }
    assert.deepEqual((await ok(get("spv", `?peluang=${AKUN}`))).rows.map((p) => [p.kode, p.jaringan]), [["B-2", 2]], "B-1 sudah dibeli jaringan ini");
    assert.deepEqual((await ok(get("spv", "?principal=divisi%20a&barang=barang"))).rows.map((x) => x.kode), ["B-2", "B-1"]);
    const id = randomUUID(), baru = { id, akunId: AKUN, jenis: "listing", principal: "DIVISI A", judul: "Listing barang dua", barang: ["B-2"], pjId: "spv", batas: hari(7) };
    assert.equal((await post("spv", { urusan: { ...baru, barang: ["B-2", "B-9"] } })).kode, 400); await ok(post("spv", { urusan: baru })); await ok(post("spv", { urusan: baru })); assert.equal((await post("spv", { urusan: { ...baru, batas: hari(9) } })).kode, 409);
    assert.deepEqual((await ok(get("spv", `?peluang=${AKUN}`))).rows, [], "yang sedang diurus tidak ditawarkan lagi");
    const satu = async (o = "spv") => (await ok(get(o, `?akun=${AKUN}`))).urusan.find((u) => u.id === id)!;
    const versi = (await satu()).versi; await ok(post("spv", { ubahUrusan: { id, aksi: "catat", versi, catatan: "Contoh barang dikirim", batas: hari(7), pjId: "dua", status: "menunggu" } }));
    assert.equal((await post("dua", { ubahUrusan: { id, aksi: "batal", versi, catatan: "Tidak jadi" } })).kode, 409); assert.equal((await satu()).pjNama, "DUA");
    const setuju = { id, aksi: "setujui", dokumen: "FORM-LISTING-1", tanggal: hari(-4) };
    assert.equal((await post("sm", { ubahUrusan: { ...setuju, versi: (await satu()).versi } })).kode, 403); await ok(post("spv", { ubahUrusan: { ...setuju, versi: (await satu()).versi } }));
    assert.equal((await satu()).barang[0].pantau?.label, "Belum dibeli");
    for (const n of [-3, -3, -1]) await q(`INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur) VALUES ($1, 'DIVISI A', $2, 'C-G01-A', 'B-2', 10, 1, 1)`, [hari(n), Math.floor(Math.random() * 1e9) + 2]);
    assert.deepEqual((await satu("petugas")).barang[0].pantau, { label: "Dibeli lagi dalam 30 hari", tone: "pos", pertama: hari(-3), lagi: hari(-1) });
    assert.deepEqual((await ok(get("spv", `?riwayat=${id}`))).riwayat.map((x) => x.aksi), ["setujui", "catat", "dibuat"]);
    // Kontrak lintas principal hanya untuk akun yang melihat semua divisi; yang hampir habis diingatkan sampai penggantinya diurus.
    const kontrak = { ...baru, id: randomUUID(), jenis: "kontrak", principal: "", judul: "Kontrak tahunan", barang: [] }; await ok(post("spv", { urusan: kontrak }));
    const v = (await ok(get("spv", `?akun=${AKUN}`))).urusan.find((u) => u.id === kontrak.id)!.versi; await ok(post("spv", { ubahUrusan: { id: kontrak.id, aksi: "setujui", versi: v, dokumen: "PKS-1", tanggal: HARI, berlakuSampai: hari(10) } }));
    assert.equal((await ok(get("spv", `?akun=${AKUN}`))).akun.kontrakHabis, 1); assert.equal((await ok(get("petugas", `?akun=${AKUN}`))).urusan.some((u) => u.id === kontrak.id), false); assert.equal((await get("petugas", `?riwayat=${kontrak.id}`)).kode, 404);
    await ok(post("spv", { urusan: { ...kontrak, id: randomUUID(), judul: "Perpanjangan kontrak" } })); assert.equal((await ok(get("spv", `?akun=${AKUN}`))).akun.kontrakHabis, 0);
});
