/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) Urusan Umum. Dua SKEMA SEKALI-PAKAI seperti lib/hr/hr-pg.test.ts: tabel public disalin (LIKE), `hr` dan umum_* dari migrasi 0084 sampai 0087; keduanya di-DROP di akhir.
 * Route ASLI dengan hak basis aplikasi, sesi Better Auth dipalsukan, tidak ada panggilan jaringan. Semua nama, kode, dan angka di sini karangan.
 * Yang dijaga: sisa barang tidak pernah kurang dari nol; pembelian yang dipecah tetap ke penyetuju yang benar; satu nota tidak diganti dua kali; barang berpindah tangan hanya bila penerimanya menekan Terima; biaya perbaikan tidak diketik ulang;
 *   kendaraan yang tidak layak jalan tidak bisa berangkat. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { geser } from "../hr/aturan.ts";
import { HALAMAN_SAYA, buangPeran, buatPeran, migrasiUji } from "../hr/uji-peran.ts";
import { CEK_AWAL } from "./aturan.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "", skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const acak = randomUUID().slice(0, 8), skema = `uji_umum_${acak}`, HR = `uji_hru_${acak}`, PERAN = `uji_peran_${acak}`;
const TABEL = ["user", "session", "user_group", "group_permission", "branch", "kontrol_audit_log", "permission_audit_log", "app_setting", "accurate_employee", "sales_profile", "sales_invoice", "sales_return", "customer", "item", "ao_control_daily", "jks_master", "kalender_kerja", "kasus", "kirim_kendaraan", "kirim_perjalanan", "kirim_nota", "kirim_srb", "super_ai_panduan", "incentive_payments", "incentive_support"];
const arah = (t: string) => t.replace(/"hr"\./g, `"${HR}".`).replace(/\bhr\./g, `${HR}.`).replace(/\bSCHEMA (IF NOT EXISTS )?hr\b/g, `SCHEMA $1${HR}`), asli = pg.Client.prototype.query as (...a: unknown[]) => unknown;
pg.Client.prototype.query = function (this: pg.Client, q: unknown, ...sisa: unknown[]) { return asli.call(this, typeof q === "string" ? arah(q) : q && typeof (q as { text?: unknown }).text === "string" ? Object.assign(q, { text: arah((q as { text: string }).text) }) : q, ...sisa); } as typeof pg.Client.prototype.query;

type J = { kode: number; error?: string } & Record<string, ReturnType<JSON["parse"]>>;
type Rute = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
type Satu = { GET: (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response> };
let admin: pg.Pool, pool: pg.Pool, terbatas: pg.Pool, kirim: typeof import("../pengiriman/db.ts"), berkas: Satu, sesi: { id: string; name: string } | null = null;
const rute = {} as Record<"umum" | "saya" | "karyawan" | "label", Rute>, id = randomUUID, q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), Y = HARI.slice(0, 4), LUSA = geser(HARI, 2), O: Record<string, string> = {};
const bungkus = async (r: Response): Promise<J> => ({ ...(r.headers.get("content-type")?.includes("json") ? await r.json() : { berkas: (await r.arrayBuffer()).byteLength }), kode: r.status }), sebagai = (u: string) => { sesi = { id: u, name: u.toUpperCase() }; };
const get = async (u: string, r: keyof typeof rute, kueri: string) => { sebagai(u); return bungkus(await rute[r].GET(new Request(`http://app.test/api/${r}?${kueri}`))); };
const buka = async (u: string, i: string) => { sebagai(u); return (await berkas.GET(new Request("http://app.test/x"), { params: Promise.resolve({ id: i }) })).status; };
const NOTA = { nama: "nota.pdf", isi: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n") };
const post = async (u: string, r: "umum" | "saya" | "karyawan", aksi: string, b: object = {}, f?: { nama: string; isi: Buffer }) => {
    sebagai(u); const isi = JSON.stringify({ aksi, ...b }), alamat = `http://app.test/api/${r}`;
    if (!f) return bungkus(await rute[r].POST(new Request(alamat, { method: "POST", headers: { "content-type": "application/json" }, body: isi })));
    const fd = new FormData(); fd.set("data", isi); fd.set("berkas", new File([new Uint8Array(f.isi)], f.nama)); return bungkus(await rute[r].POST(new Request(alamat, { method: "POST", body: fd })));
};
const ok = async (p: Promise<J>) => { const r = await p; assert.equal(r.kode, 200, `${r.kode} ${r.error}`); return r; }, tolak = async (p: Promise<J>, kode: number, pesan: RegExp) => { const r = await p; assert.equal(r.kode, kode, JSON.stringify(r).slice(0, 300)); assert.match(r.error ?? "", pesan); };
const nyata = async (s: string, v: unknown[] = []) => Number((await q(`SELECT (${s})::float8 AS n`, v))[0].n), sisa = (b: string) => nyata("SELECT coalesce(sum(jumlah), 0) FROM umum_gerak WHERE barang_id = $1", [b]);
const minta = (x: object = {}) => ({ id: id(), jenis: "barang", nama: "Kertas A4", jumlah: 2, satuan: "rim", alasan: "Cetak laporan", sebelum: LUSA, spek: "", mendesak: "", ...x });
const barang = async (nama: string, awal: number, x: object = {}) => { const i = id(); await ok(post("ga", "umum", "barang", { id: i, baru: true, nama, jenis: "habis", satuan: "rim", awal, ...x })); return i; };
const aset = async (nama: string, x: object = {}) => { const i = id(); await ok(post("ga", "umum", "aset", { id: i, baru: true, nama, kelompok: "komputer", milik: "sendiri", kondisi: "baik", lokasi: "Kantor", ...x })); return { id: i, kode: (await q("SELECT kode FROM umum_aset WHERE id = $1", [i]))[0].kode as string }; };
/** Diajukan `u`, dibelikan `nilai`, belum disetujui. */
const beli = async (u: string, nilai: number, x: object = {}, v: object = {}) => { const m = minta(x), i = id(); await ok(post(u, u === "ga" ? "umum" : "saya", "minta", m)); await ok(post("ga", "umum", "beli", { id: i, tawaran: [{ pemasok: "Toko Contoh", harga: nilai }], pilih: 0, minta: [{ id: m.id, nilai }], ...v })); return { id: i, minta: m.id }; };
const tingkat = async (i: string) => (await ok(get("ga", "umum", "bagian=permintaan"))).beli.find((b: { id: string }) => b.id === i);

before(async () => {
    if (!PG_URL) return;
    admin = new pg.Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        if (!(await admin.query(`SELECT to_regclass($1) AS ada`, [`public."${t}"`])).rows[0].ada) continue;
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
        for (const { k } of (await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t])).rows) await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const w = new URL(PG_URL); w.searchParams.set("options", `-c search_path=${skema}`);
    await buatPeran(admin, skema, PERAN); const wa = new URL(PG_URL); wa.searchParams.set("options", `-c search_path=${skema} -c role=${PERAN}`);
    pool = new pg.Pool({ connectionString: w.toString(), max: 4 }); terbatas = new pg.Pool({ connectionString: wa.toString(), max: 1 });
    for (const f of ["0084_karyawan", "0085_gaji", "0086_kinerja_rekrutmen_pelatihan", "0087_urusan_umum", "0087_urusan_umum", "0088_pemasok_dokumen_ruangan", ...HALAMAN_SAYA]) await pool.query(await migrasiUji(f, PERAN)); // 0087 dua kali: bisa diulang
    for (const [u, ...izin] of [["ga", "umum.kelola"], ["ga2", "umum.kelola", "umum.setuju"], ["setuju", "umum.setuju"], ["atas", "umum.setuju_atas"], ["finance", "umum.bayar"], ["atur", "umum.atur"], ["hrd", "karyawan.kelola", "karyawan.lihat"], ["kirim", "pengiriman.atur"], ["driver", "pengiriman.driver"], ["ani"], ["budi"], ["luar"]]) {
        await q(`INSERT INTO "user" (id, name, email, role, "createdAt") VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff', now())`, [u]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [u]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [u, k]);
    }
    const bagian = id(), jabatan = id();
    await q(`INSERT INTO hr.bagian (id, nama, oleh_nama, pada) VALUES ($1, 'Gudang', 'UJI', now())`, [bagian]); await q(`INSERT INTO hr.jabatan (id, nama, bagian_id, tingkat, posisi, oleh_nama, pada) VALUES ($1, 'Admin Gudang', $2, 5, 3, 'UJI', now())`, [jabatan, bagian]);
    let n = 0;
    for (const [k, akun] of [["ani", "ani"], ["budi", "budi"], ["driver", "driver"], ["finance", "finance"], ["tanpa", null]] as const) {
        O[k] = id(); n++;
        await q(`INSERT INTO hr.karyawan (id, nomor, nama, no_hp, user_id, dibuat_nama, dibuat_pada, diubah_pada) VALUES ($1, $2, $3, $4, $5, 'UJI', now(), now())`, [O[k], `0000${10 + n}`, `${k.toUpperCase()} CONTOH`, `081100000${10 + n}`, akun]);
        await q(`INSERT INTO hr.masa_kerja (id, karyawan_id, ikatan, awal, mulai, oleh_nama, pada) VALUES ($1, $2, 'tetap', '2024-01-01', '2024-01-01', 'UJI', now())`, [id(), O[k]]); await q(`INSERT INTO hr.tugas (id, karyawan_id, jenis, jabatan_id, mulai, alasan, oleh_nama, pada) VALUES ($1, $2, 'utama', $3, '2024-01-01', 'Uji', 'UJI', now())`, [id(), O[k], jabatan]);
    }
    await q(`INSERT INTO kirim_kendaraan (id, plat, jenis, driver_id, aktif) VALUES (1, 'DD 1001 XX', 'Truk', 'driver', true), (2, 'DD 1002 XX', 'Pikap', NULL, true)`);
    Object.assign(process.env, { DATABASE_URL: wa.toString(), NODE_ENV: "development", BETTER_AUTH_URL: "https://app.test" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, role: "staff", email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    globalThis.fetch = (async (u: string | URL) => { throw new Error(`uji tidak boleh keluar: ${String(u)}`); }) as typeof fetch;
    Object.assign(rute, { umum: await import("../../app/api/umum/route.ts"), saya: await import("../../app/api/saya/route.ts"), karyawan: await import("../../app/api/karyawan/route.ts"), label: await import("../../app/api/umum/label/route.ts") });
    berkas = await import("../../app/api/umum/berkas/[id]/route.ts"); kirim = await import("../pengiriman/db.ts");
});
after(async () => { if (!PG_URL) return; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await terbatas.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.query(`DROP SCHEMA IF EXISTS ${HR} CASCADE`); await buangPeran(admin, PERAN); await admin.end(); });

test("izin: layar petugas tertutup tanpa izinnya, tiap izin hanya punya tindakannya, dan yang belum terdaftar tidak bisa meminta", { skip }, async () => {
    for (const b of ["permintaan", "barang", "aset", "perbaikan", "hitung", "pilihan"]) { await tolak(get("ani", "umum", `bagian=${b}`), 403, /Halaman Saya/); await ok(get("setuju", "umum", `bagian=${b}`)); }
    await tolak(post("ani", "umum", "barang"), 403, /Halaman Saya/); await tolak(post("setuju", "umum", "barang"), 403, /izin untuk tindakan ini/); await tolak(post("ga", "umum", "setelan"), 403, /izin/); await tolak(post("ga", "umum", "putusGanti"), 403, /izin/); await tolak(post("finance", "umum", "langkahBeli"), 403, /izin/);
    for (const a of ["toString", "ngawur"]) await tolak(post("ga", "umum", a), 400, /tidak dikenal/);
    await tolak(post("luar", "saya", "minta", minta()), 403, /Hubungi HRD/); await tolak(post("ani", "saya", "minta", minta({ stok: true })), 403, /petugas umum/); await tolak(get("setuju", "label", "kode=AST-0001"), 403, /petugas umum/);
    assert.equal((await ok(get("luar", "saya", "bagian=barang"))).terdaftar, false);
});

test("Q468-Q472, Q492-Q496: dipenuhi dari sisa, tidak pernah kurang dari nol walau dikirim bersamaan, dan ditutup pemohonnya", { skip }, async () => {
    const k = await barang("Kertas A4", 5), a = minta({ barangId: k, jumlah: 3 }), b = minta({ barangId: k, jumlah: 4 });
    const r = await ok(post("ani", "saya", "minta", a)); assert.match(r.nomor, new RegExp(`^PB-${Y}-\\d{3}$`)); await ok(post("ani", "saya", "minta", a)); await ok(post("budi", "saya", "minta", b));
    assert.equal(await nyata("SELECT count(*) FROM umum_minta"), 2, "kiriman ulang tidak menggandakan");
    await tolak(post("budi", "saya", "langkahMinta", { id: a.id, langkah: "batal", ket: "x" }), 404, /./); await tolak(post("ani", "saya", "langkahMinta", { id: a.id, langkah: "serah" }), 409, /petugas umum/);
    // Lima rim, dua permintaan berjumlah tujuh: hanya satu yang bisa dipenuhi.
    const hasil = await Promise.all([a, b].map((m) => post("ga", "umum", "langkahMinta", { id: m.id, langkah: "serah" })));
    assert.deepEqual(hasil.map((x) => x.kode).sort(), [200, 409]); assert.ok([1, 2].includes(await sisa(k)));
    const jadi = hasil[0].kode === 200 ? { m: a, u: "ani", lain: "budi" } : { m: b, u: "budi", lain: "ani" };
    assert.equal((await ok(get(jadi.u, "saya", "jumlah=1"))).barang, 1); assert.equal((await ok(get(jadi.lain, "saya", "jumlah=1"))).barang, 0);
    await tolak(post("ga", "umum", "langkahMinta", { id: jadi.m.id, langkah: "terima" }), 409, /tanpa konfirmasi pemohon/); await ok(post(jadi.u, "saya", "langkahMinta", { id: jadi.m.id, langkah: "terima" }));
    await tolak(post("ga", "umum", "gerak", { id: id(), barangId: k, jenis: "keluar", jumlah: 50, karyawanId: O.ani }), 409, /hanya/); await tolak(post("ga", "umum", "gerak", { id: id(), barangId: k, jenis: "hitung", jumlah: 0 }), 400, /sebab bedanya/);
    await ok(post("ga", "umum", "gerak", { id: id(), barangId: k, jenis: "hitung", jumlah: 0, ket: "Basah kena bocor" })); assert.equal(await sisa(k), 0);
    const x = (await ok(get("ga", "umum", "bagian=barang"))).rows.find((y: { id: string }) => y.id === k); assert.deepEqual([x.sisa, x.pakai, x.dihitung], [0, jadi.m.jumlah, HARI], "yang hilang saat dihitung bukan pemakaian");
    await tolak(post("ga", "umum", "barang", { id: id(), baru: true, nama: "kertas a4", jenis: "habis", satuan: "rim" }), 409, /sudah ada/);
});

test("Q473, Q475: tingkat penyetuju menurut nilai, pembelian yang dipecah dijumlahkan, dan nilai yang berubah disetujui ulang", { skip }, async () => {
    const b1 = await beli("ani", 400_000, { jenis: "lain", nama: "Spanduk" }); assert.deepEqual([(await tingkat(b1.id)).tingkat.atas, (await tingkat(b1.id)).tingkat.batas], [true, null], "tanpa batas nilai, semuanya ke yang berwenang untuk nilai besar");
    await tolak(post("setuju", "umum", "langkahBeli", { id: b1.id, langkah: "setuju", dilihat: 400_000 }), 409, /di atas batas/);
    const s = (await ok(get("atur", "umum", "bagian=pilihan"))).setelan; await ok(post("atur", "umum", "setelan", { ...s, batas: 1_000_000, batasMendesak: 3_000_000, lokasi: ["Kantor", "Gudang"] })); await tolak(post("atur", "umum", "setelan", { ...s, batas: 5 }), 409, /baru saja diubah/);
    await tolak(post("setuju", "umum", "langkahBeli", { id: b1.id, langkah: "setuju", dilihat: 1 }), 409, /./); await ok(post("setuju", "umum", "langkahBeli", { id: b1.id, langkah: "setuju", dilihat: 400_000 }));
    const b2 = await beli("ani", 700_000, { jenis: "lain", nama: "Umbul-umbul" }), t2 = await tingkat(b2.id); assert.deepEqual([t2.tingkat.atas, t2.tingkat.dasar, t2.serupa.length], [true, 1_100_000, 1]); await tolak(post("setuju", "umum", "langkahBeli", { id: b2.id, langkah: "setuju", dilihat: 1_100_000 }), 409, /di atas batas/);
    assert.equal((await ok(get("setuju", "umum", "jumlah=1"))).beli, 0); assert.equal((await ok(get("atas", "umum", "jumlah=1"))).beli, 1); await ok(post("atas", "umum", "langkahBeli", { id: b2.id, langkah: "tolak", ket: "Pakai yang ada", dilihat: 1_100_000 }));
    assert.equal((await q("SELECT status, beli_id FROM umum_minta WHERE id = $1", [b2.minta]))[0].status, "diajukan", "permintaannya kembali ke petugas");
    const b3 = await beli("budi", 2_500_000, { jenis: "lain", nama: "Sewa genset", mendesak: "Listrik padam" }); assert.equal((await tingkat(b3.id)).tingkat.atas, false, "yang mendesak memakai batasnya sendiri");
    const m = minta({ jenis: "lain", nama: "Air minum" }); await ok(post("budi", "saya", "minta", m)); const t = [{ pemasok: "A", harga: 50_000 }, { pemasok: "B", harga: 40_000 }], isi = { id: id(), tawaran: t, pilih: 0, minta: [{ id: m.id, nilai: 50_000 }] };
    await tolak(post("ga", "umum", "beli", isi), 400, /bukan yang termurah/); await tolak(post("ga", "umum", "beli", { ...isi, pilih: 1 }), 400, /tidak sama/); await ok(post("ga", "umum", "beli", { ...isi, alasan: "Diantar hari ini" }));
    // Yang datang lebih mahal kembali ke penyetuju dan belum tercatat datang.
    const datang = { id: b1.id, tanggal: HARI, fakturNo: "F-1", baris: [{ id: b1.minta, jumlah: 2, nilai: 450_000, ket: "Terpasang" }] }; await tolak(post("ga", "umum", "datang", datang), 400, /disetujui ulang/); assert.equal((await ok(post("ga", "umum", "datang", { ...datang, alasan: "Ukuran lebih besar" }))).ulang, true);
    assert.equal((await tingkat(b1.id)).status, "menunggu"); await ok(post("atas", "umum", "langkahBeli", { id: b1.id, langkah: "setuju", dilihat: (await tingkat(b1.id)).tingkat.dasar })); await ok(post("ga", "umum", "datang", datang)); await ok(post("ga", "umum", "datang", datang));
    const b4 = await beli("budi", 10_000, { jenis: "lain", nama: "Lem" }); await ok(post("atas", "umum", "langkahBeli", { id: b4.id, langkah: "setuju", dilihat: (await tingkat(b4.id)).tingkat.dasar })); await tolak(post("ga", "umum", "datang", { ...datang, id: b4.id, baris: [{ id: b4.minta, jumlah: 1, nilai: 10_000, ket: "Ada" }] }), 409, /sudah dicatat/);
    // Menyetujui yang disusun sendiri harus beralasan.
    const m5 = minta({ jenis: "lain", nama: "Pulpen" }), i5 = id(); await ok(post("ga2", "umum", "minta", m5)); await ok(post("ga2", "umum", "beli", { id: i5, tawaran: [{ pemasok: "C", harga: 5000 }], pilih: 0, minta: [{ id: m5.id, nilai: 5000 }] })); await tolak(post("ga2", "umum", "langkahBeli", { id: i5, langkah: "setuju", dilihat: 5000 }), 409, /menyusun atau meminta pembelian ini/);
});

test("Q474, Q494: barang yang dibeli masuk dan langsung keluar untuk pemohonnya; pembelian persediaan menambah sisa beserta harganya", { skip }, async () => {
    const k = await barang("Tinta", 0, { satuan: "botol", minimum: 4 }); assert.equal((await ok(get("ga", "umum", "bagian=barang"))).rows.find((x: { id: string }) => x.id === k).kurang, 4);
    const b = await beli("ga", 300_000, { barangId: k, jumlah: 3, stok: true }), satu = (await ok(get("ga", "umum", "bagian=barang"))).rows.find((x: { id: string }) => x.id === k); assert.deepEqual([satu.dipesan, satu.kurang], [3, 1]);
    await ok(post("setuju", "umum", "langkahBeli", { id: b.id, langkah: "setuju", dilihat: 300_000 })); await ok(post("ga", "umum", "datang", { id: b.id, tanggal: HARI, fakturNo: "F-2", baris: [{ id: b.minta, jumlah: 3, nilai: 300_000 }] }, NOTA)); assert.equal(await sisa(k), 3);
    const c = await beli("budi", 90_000, { barangId: k, jumlah: 1 }), dasar = (await tingkat(c.id)).tingkat.dasar; await ok(post(dasar > 1_000_000 ? "atas" : "setuju", "umum", "langkahBeli", { id: c.id, langkah: "setuju", dilihat: dasar })); await ok(post("ga", "umum", "datang", { id: c.id, tanggal: HARI, fakturNo: "F-3", baris: [{ id: c.minta, jumlah: 1, nilai: 90_000 }] }));
    assert.equal(await sisa(k), 3); assert.equal((await q("SELECT harga::float8 AS h FROM umum_gerak WHERE minta_id = $1 AND jenis = 'keluar'", [c.minta]))[0].h, 90_000); assert.equal((await q("SELECT bagian FROM umum_gerak WHERE minta_id = $1 AND jenis = 'keluar'", [c.minta]))[0].bagian, "Gudang");
});

test("Q476: uang pribadi hanya diganti sesudah disetujui, tidak melebihi nilainya, satu nota sekali, dan bukan oleh orangnya sendiri", { skip }, async () => {
    const b = await beli("finance", 200_000, { jenis: "lain", nama: "Meterai" }), g = { mintaId: b.minta, tanggal: HARI, notaNo: "N-1", nilai: 150_000 };
    await tolak(post("finance", "saya", "ganti", { id: id(), ...g }, NOTA), 409, /belum disetujui/); await ok(post("setuju", "umum", "langkahBeli", { id: b.id, langkah: "setuju", dilihat: 200_000 })); await tolak(post("finance", "saya", "ganti", { id: id(), ...g }), 400, /foto notanya/); await tolak(post("ani", "saya", "ganti", { id: id(), ...g }, NOTA), 404, /./);
    const i = id(); await ok(post("finance", "saya", "ganti", { id: i, ...g }, NOTA)); await ok(post("finance", "saya", "ganti", { id: i, ...g }, NOTA)); await tolak(post("finance", "saya", "ganti", { id: id(), ...g }, NOTA), 409, /tinggal Rp 50.000/); await tolak(post("finance", "saya", "ganti", { id: id(), ...g, nilai: 50_001 }, NOTA), 409, /tinggal/);
    await tolak(post("finance", "umum", "putusGanti", { id: i, putusan: "bayar", buktiNo: "B-1" }), 403, /orang Finance yang lain/); await tolak(post("ga", "umum", "langkahBeli", { id: b.id, langkah: "batal", ket: "x" }), 409, /uang sendiri/); assert.equal((await ok(get("finance", "umum", "jumlah=1"))).ganti, 0);
    await q("INSERT INTO group_permission (group_id, permission_key) VALUES ('atas', 'umum.bayar')"); await ok(post("atas", "umum", "putusGanti", { id: i, putusan: "bayar", buktiNo: "B-1" })); await tolak(post("atas", "umum", "putusGanti", { id: i, putusan: "tolak", ket: "x" }), 409, /sudah diputuskan/); await q("DELETE FROM group_permission WHERE group_id = 'atas' AND permission_key = 'umum.bayar'");
    const nota = (await q("SELECT nota_id FROM umum_ganti WHERE id = $1", [i]))[0].nota_id; assert.deepEqual([await buka("finance", nota), await buka("ga", nota), await buka("ani", nota), await buka("budi", nota)], [200, 200, 404, 404], "nota tidak terbuka untuk karyawan lain");
});

test("Q497-Q499, Q507: barang berpindah tangan hanya bila penerimanya menekan Terima; pemegang tidak melihat harganya", { skip }, async () => {
    const x = await aset("Laptop Contoh", { seri: "SN-1", harga: 9_000_000, pemasok: "Toko Contoh" }); assert.match(x.kode, /^AST-\d{4}$/); await tolak(post("ga", "umum", "aset", { id: id(), baru: true, nama: "Lain", kelompok: "komputer", milik: "sendiri", kondisi: "baik", seri: "sn-1" }), 409, /sudah dipakai/);
    const s = { id: id(), asetId: x.id, keId: O.ani, kondisi: "baik", kelengkapan: "Charger", ket: "" }; await ok(post("ga", "umum", "serahkan", s)); await tolak(post("ga", "umum", "serahkan", { ...s, id: id(), keId: O.budi }), 409, /belum dijawab/); await tolak(post("ga", "umum", "serahkan", { ...s, id: id(), keId: O.tanpa }), 409, /belum dijawab|akun/);
    await tolak(post("budi", "saya", "jawabSerah", { id: s.id, jawab: "terima" }), 404, /./); await tolak(post("ga", "umum", "jawabSerah", { id: s.id, jawab: "terima" }), 403, /penerimanya sendiri/); assert.equal((await ok(get("ani", "saya", "jumlah=1"))).barang >= 1, true);
    await tolak(post("ani", "saya", "jawabSerah", { id: s.id, jawab: "tolak" }), 400, /tidak sesuai/); await ok(post("ani", "saya", "jawabSerah", { id: s.id, jawab: "terima" }));
    const lihat = await ok(get("ani", "saya", `bagian=barang&kode=${x.kode}`)); assert.equal(lihat.aset.nama, "Laptop Contoh"); assert.equal(lihat.biaya, null); assert.ok(!("harga" in lihat.aset) && !JSON.stringify(lihat).includes("9000000")); await tolak(get("budi", "saya", `bagian=barang&kode=${x.kode}`), 404, /bukan barang/);
    assert.equal((await ok(get("ga", "umum", `bagian=rinci&kode=${x.kode}`))).aset.harga, 9_000_000); assert.deepEqual((await ok(get("ani", "saya", "bagian=barang"))).pegang.map((p: { kode: string; status: string }) => [p.kode, p.status]), [[x.kode, "diterima"]]);
    // Yang keluar kerja masih memegang barang: disebut di pekerjaan yang ditinggalkan dan di daftar aset.
    const orang = await ok(get("hrd", "karyawan", `bagian=profil&id=${O.ani}`)); assert.equal(orang.sisa.barang, 1);
    await ok(post("ga", "umum", "serahkan", { id: id(), asetId: x.id, keId: null, kondisi: "kurang", ket: "Baterai lemah", lokasi: "Gudang" })); assert.deepEqual((await ok(get("ani", "saya", "bagian=barang"))).pegang, []); assert.deepEqual((await q("SELECT kondisi, lokasi FROM umum_aset WHERE id = $1", [x.id]))[0], { kondisi: "kurang", lokasi: "Gudang" });
    const label = await get("ga", "label", `kode=${x.kode},AST-9999,x'`); assert.equal(label.kode, 200); assert.ok(label.berkas > 1000); await tolak(get("ga", "label", "kode=';"), 400, /Pilih aset/);
});

test("Q504, Q505: permintaan aset yang datang langsung terdaftar dan menunggu diterima pemohonnya", { skip }, async () => {
    const b = await beli("budi", 900_000, { jenis: "aset", nama: "Kursi kerja", jumlah: 1, satuan: "unit" }), dasar = (await tingkat(b.id)).tingkat.dasar; await ok(post("atas", "umum", "langkahBeli", { id: b.id, langkah: "setuju", dilihat: dasar }));
    const d = { id: b.id, tanggal: HARI, fakturNo: "F-9", baris: [{ id: b.minta, jumlah: 1, nilai: 900_000 }] }; await tolak(post("ga", "umum", "datang", d), 400, /kelompok aset/); const r = await ok(post("ga", "umum", "datang", { ...d, baris: [{ ...d.baris[0], kelompok: "mebel" }] })); assert.equal(r.aset.length, 1);
    const p = (await ok(get("budi", "saya", "bagian=barang"))).pegang[0]; assert.deepEqual([p.asetId, p.status], [r.aset[0], "menunggu"]); await ok(post("budi", "saya", "jawabSerah", { id: p.id, jawab: "tolak", ket: "Salah warna" })); assert.equal(await statusMinta(b.minta), "diserahkan");
    // Diserahkan ulang tanpa menyebut permintaannya: tetap menutup permintaan yang sama, dan tidak perlu ditekan dua kali.
    const lagi = { id: id(), asetId: r.aset[0], keId: O.budi, kondisi: "baik" }; await ok(post("ga", "umum", "serahkan", lagi)); const tunggu = (await ok(get("budi", "saya", "jumlah=1"))).barang; await ok(post("budi", "saya", "jawabSerah", { id: lagi.id, jawab: "terima" })); assert.equal(await statusMinta(b.minta), "selesai"); assert.equal((await ok(get("budi", "saya", "jumlah=1"))).barang, tunggu - 1);
    assert.equal(await nyata("SELECT harga FROM umum_aset WHERE id = $1", [r.aset[0]]), 900_000);
    const dua = await beli("budi", 600_000, { jenis: "aset", nama: "Meja kerja", jumlah: 2, satuan: "unit" }); await ok(post("atas", "umum", "langkahBeli", { id: dua.id, langkah: "setuju", dilihat: (await tingkat(dua.id)).tingkat.dasar })); const u = await ok(post("ga", "umum", "datang", { id: dua.id, tanggal: HARI, fakturNo: "F-10", baris: [{ id: dua.minta, jumlah: 2, nilai: 600_000, kelompok: "mebel" }] }));
    for (const [i, asetId] of u.aset.entries()) { const s = { id: id(), asetId, keId: O.budi, kondisi: "baik" }; await ok(post("ga", "umum", "serahkan", s)); await ok(post("budi", "saya", "jawabSerah", { id: s.id, jawab: "terima" })); assert.equal(await statusMinta(dua.minta), i ? "selesai" : "diserahkan"); }
});
const statusMinta = async (x: string) => (await q("SELECT status FROM umum_minta WHERE id = $1", [x]))[0].status;

let RUSAK = "";
test("Q524-Q534: laporan rusak sampai dipastikan pelapornya; biayanya dari permintaan jasa dan suku cadang, tidak diketik lagi", { skip }, async () => {
    const x = await aset("Printer Contoh", { kelompok: "printer", garansiSampai: geser(HARI, 30) }), lapor = { id: id(), asetId: x.id, gejala: "Kertas macet", berhenti: true }; RUSAK = x.id;
    await tolak(post("ani", "saya", "lapor", lapor), 404, /./); const s = { id: id(), asetId: x.id, keId: O.ani, kondisi: "baik" }; await ok(post("ga", "umum", "serahkan", s)); await ok(post("ani", "saya", "jawabSerah", { id: s.id, jawab: "terima" }));
    const r = await ok(post("ani", "saya", "lapor", lapor)); assert.equal(r.prioritas, "tinggi"); assert.equal((await q("SELECT kondisi FROM umum_aset WHERE id = $1", [x.id]))[0].kondisi, "rusak"); await tolak(post("ani", "saya", "lapor", { ...lapor, id: id() }), 409, /sudah dilaporkan/);
    await tolak(post("ga", "umum", "langkahRusak", { id: lapor.id, langkah: "tangani" }), 400, /siapa yang mengerjakan/); await ok(post("ga", "umum", "langkahRusak", { id: lapor.id, langkah: "tangani", pelaksana: "Bengkel Contoh", janji: LUSA }));
    const suku = await barang("Rol kertas", 2, { jenis: "suku", satuan: "buah" }); await q("UPDATE umum_gerak SET harga = 25000 WHERE barang_id = $1", [suku]); await ok(post("ga", "umum", "gerak", { id: id(), barangId: suku, jenis: "keluar", jumlah: 1, rusakId: lapor.id }));
    const jasa = await beli("ga", 150_000, { jenis: "jasa", nama: "Servis printer", rusakId: lapor.id }), selesai = { id: lapor.id, langkah: "selesai", sebab: "Rol aus", tindakan: "Rol diganti", kondisi: "baik", garansiSampai: geser(HARI, 14) }; await tolak(post("ga", "umum", "langkahRusak", selesai), 409, /belum selesai/);
    const dasar = (await tingkat(jasa.id)).tingkat; await ok(post(dasar.atas ? "atas" : "setuju", "umum", "langkahBeli", { id: jasa.id, langkah: "setuju", dilihat: dasar.dasar })); await ok(post("ga", "umum", "datang", { id: jasa.id, tanggal: HARI, fakturNo: "F-20", baris: [{ id: jasa.minta, jumlah: 2, nilai: 150_000, ket: "Selesai" }] }));
    await ok(post("ga", "umum", "langkahRusak", selesai)); const d = await ok(get("ga", "umum", `bagian=rusak&id=${lapor.id}`)); assert.deepEqual([d.biaya, d.suku.length, d.minta.length, d.garansiAset], [175_000, 1, 1, geser(HARI, 30)]);
    await ok(post("ani", "saya", "langkahRusak", { id: lapor.id, langkah: "ulang", ket: "Masih macet" })); assert.equal((await q("SELECT kondisi FROM umum_aset WHERE id = $1", [x.id]))[0].kondisi, "rusak"); await ok(post("ga", "umum", "langkahRusak", selesai)); await tolak(post("ga", "umum", "langkahRusak", { id: lapor.id, langkah: "setuju" }), 409, /tanpa kepastian pelapor/); await ok(post("ani", "saya", "langkahRusak", { id: lapor.id, langkah: "setuju" }));
    const l2 = { id: id(), asetId: x.id, gejala: "Macet lagi" }; await ok(post("ani", "saya", "lapor", l2)); const dua = await ok(get("ga", "umum", "bagian=perbaikan")), y = dua.rows.find((z: { id: string }) => z.id === l2.id); assert.match(y.garansiLalu, /Bengkel Contoh/); assert.deepEqual([y.ulangan.kali, y.ulangan.berulang, y.prioritas], [2, false, "biasa"]);
    assert.equal((await ok(get("ani", "saya", "bagian=barang"))).rusak.some((z: object) => "biaya" in z), false, "pelapor tidak melihat biayanya");
});

test("Q510-Q519: kendaraan yang tidak layak tidak bisa berangkat, kilometer tidak mundur, dan nota BBM harus cocok", { skip }, async () => {
    await tolak(post("ga", "umum", "aset", { id: id(), baru: true, nama: "Truk", kelompok: "kendaraan", milik: "sendiri", kondisi: "baik" }), 400, /daftar Pengiriman/); const x = await aset("Truk Contoh", { kelompok: "kendaraan", kendaraanId: 1 }); await tolak(post("ga", "umum", "aset", { id: id(), baru: true, nama: "Truk", kelompok: "kendaraan", milik: "sendiri", kondisi: "baik", kendaraanId: 1 }), 409, /sudah terdaftar/);
    const cek = (buruk: string | null) => CEK_AWAL.map((c) => ({ nama: c.nama, baik: c.nama !== buruk, ket: c.nama === buruk ? "Tidak pakem" : "" })), catat = (u: string, b: object, f?: typeof NOTA) => post(u, u === "ga" ? "umum" : "saya", "kendaraan", { id: id(), asetId: x.id, tanggal: HARI, ...b }, f);
    await tolak(catat("ani", { jenis: "cek", km: 1000, cek: cek(null) }), 404, /./); await tolak(catat("driver", { jenis: "cek", km: 1000, cek: [] }), 400, /Isi hasil/); assert.equal((await ok(catat("driver", { jenis: "cek", km: 1000, cek: cek(null) }))).layak, true);
    const atur = { id: "kirim", nama: "KIRIM", izin: new Set(["pengiriman.atur"]) }, susun = () => kirim.simpanPerjalanan({ tanggal: HARI, kendaraanId: 1, driverId: "driver", kernet: "" }, atur, HARI), p = await susun(); assert.ok("id" in p, JSON.stringify(p));
    const r = await ok(catat("driver", { jenis: "cek", km: 1010, cek: cek("Rem") })); assert.equal(r.layak, false); assert.match(r.laporan, /^RK-/); assert.match(JSON.stringify(await susun()), /tidak layak jalan|tercatat rusak/); assert.match(JSON.stringify(await kirim.berangkat(p.id, atur)), /KENDARAAN_DITAHAN/);
    await tolak(catat("driver", { jenis: "cek", km: 1010, cek: cek(null) }), 409, /sedang ditahan/); const truk = (await ok(get("driver", "saya", "bagian=barang"))).kendaraan[0]; assert.deepEqual([truk.km, truk.cekHariIni, Boolean(truk.halangan)], [1010, true, true]);
    const [lap] = await q("SELECT id FROM umum_rusak WHERE nomor = $1", [r.laporan]); await ok(post("ga", "umum", "langkahRusak", { id: lap.id, langkah: "tangani", pelaksana: "Bengkel" })); await ok(post("ga", "umum", "langkahRusak", { id: lap.id, langkah: "selesai", sebab: "Kampas habis", tindakan: "Kampas diganti", kondisi: "baik" }));
    assert.match(JSON.stringify(await susun()), /tidak layak jalan/, "selesai di bengkel belum berarti dinyatakan siap"); await ok(catat("ga", { jenis: "cek", km: 1012, cek: cek(null) })); assert.ok("id" in await susun());
    const bbm = { jenis: "bbm", km: 1100, liter: 40, harga: 6800, nilai: 272_000, notaNo: "SPBU-1" }; await tolak(catat("driver", { ...bbm, nilai: 300_000 }), 409, /tidak sama/); await tolak(catat("driver", { ...bbm, km: 900 }), 409, /lebih kecil/); await tolak(catat("driver", { ...bbm, sendiri: true }), 400, /foto notanya/); await ok(catat("driver", { ...bbm, sendiri: true }, NOTA)); await tolak(catat("driver", bbm), 409, /sudah dicatat/);
    const g = (await ok(get("finance", "umum", "bagian=permintaan"))).ganti.find((z: { untuk: string }) => z.untuk.includes("Truk Contoh")); assert.equal(g.nilai, 272_000); await ok(post("finance", "umum", "putusGanti", { id: g.id, putusan: "bayar", buktiNo: "K-1" }));
    await ok(catat("driver", { jenis: "kejadian", ket: "Spion pecah tersenggol di pasar" })); const d = await ok(get("ga", "umum", `bagian=rinci&id=${x.id}`)), kej = d.catatan.find((c: { jenis: string }) => c.jenis === "kejadian"); assert.deepEqual([d.kmAkhir, d.biaya.bbm, d.biaya.total, d.biaya.jarak, d.biaya.perKm], [1100, 272_000, 272_000, 100, 2720]);
    await ok(post("ga", "umum", "selesaiKejadian", { id: kej.id, ket: "Spion diganti" })); await tolak(post("ga", "umum", "selesaiKejadian", { id: kej.id, ket: "Lain" }), 409, /sudah diselesaikan/);
    // Ban menempel ke kendaraan, dan kilometernya dari selisih pasang dan lepas.
    const ban = await aset("Ban Contoh", { kelompok: "ban" }); await ok(post("ga", "umum", "ban", { asetId: ban.id, indukId: x.id, km: 1100 })); await tolak(post("ga", "umum", "serahkan", { id: id(), asetId: ban.id, keId: O.ani, kondisi: "baik" }), 409, /terpasang/); await tolak(post("ga", "umum", "ban", { asetId: ban.id, indukId: null, km: 1000 }), 409, /lebih kecil/); await ok(post("ga", "umum", "ban", { asetId: ban.id, indukId: null, km: 1600 })); assert.equal(await nyata("SELECT km_total FROM umum_aset WHERE id = $1", [ban.id]), 500);
    // Dijual: kendaraannya tidak lagi bisa dipilih di Pengiriman.
    const l = id(); await ok(post("ga", "umum", "lepas", { id: l, asetId: x.id, cara: "jual", alasan: "Sudah tua", taksiran: 50_000_000 })); await tolak(post("setuju", "umum", "putusLepas", { id: l, putusan: "setuju" }), 403, /izin/); await tolak(post("ga", "umum", "putusLepas", { id: l, putusan: "selesai", nilai: 1 }), 409, /berubah/); await ok(post("atas", "umum", "putusLepas", { id: l, putusan: "setuju" })); await tolak(post("ga", "umum", "putusLepas", { id: l, putusan: "selesai", nilai: null, dokumen: "BA-1" }), 400, /hasil penjualannya/);
    await ok(post("ga", "umum", "putusLepas", { id: l, putusan: "selesai", nilai: 45_000_000, dokumen: "BA-1" })); assert.deepEqual((await q("SELECT s.kondisi, k.aktif FROM umum_aset s JOIN kirim_kendaraan k ON k.id = s.kendaraan_id WHERE s.id = $1", [x.id]))[0], { kondisi: "dilepas", aktif: false });
});

const setuju = async (i: string) => { const t = (await tingkat(i)).tingkat; return ok(post(t.atas ? "atas" : "setuju", "umum", "langkahBeli", { id: i, langkah: "setuju", dilihat: t.dasar })); };
const terima = async (u: string) => { for (const p of (await ok(get(u, "saya", "bagian=barang"))).pegang) if (p.status === "menunggu") await ok(post(u, "saya", "jawabSerah", { id: p.id, jawab: "terima" })); };

test("pembelian yang datang lebih mahal: yang dipecah tetap terhitung, dan uang karyawan tidak diganti sebelum disetujui ulang", { skip }, async () => {
    const kecil = await beli("driver", 1000, { jenis: "lain", nama: "Terpal" }); await setuju(kecil.id); const besar = await beli("driver", 990_000, { jenis: "lain", nama: "Tali" }); assert.equal((await tingkat(besar.id)).tingkat.atas, false); await setuju(besar.id);
    assert.equal((await ok(post("ga", "umum", "datang", { id: kecil.id, tanggal: HARI, fakturNo: "F-30", alasan: "Harga naik", baris: [{ id: kecil.minta, jumlah: 2, nilai: 900_000, ket: "Ada" }] }))).ulang, true);
    const t = (await tingkat(kecil.id)).tingkat; assert.deepEqual([t.atas, t.dasar], [true, 1_890_000]); await tolak(post("setuju", "umum", "langkahBeli", { id: kecil.id, langkah: "setuju", dilihat: t.dasar }), 409, /di atas batas/);
    const b = await beli("finance", 200_000, { jenis: "lain", nama: "Cat tembok" }), g = id(); await setuju(b.id); await ok(post("finance", "saya", "ganti", { id: g, mintaId: b.minta, tanggal: HARI, notaNo: "N-30", nilai: 200_000 }, NOTA));
    await ok(post("ga", "umum", "datang", { id: b.id, tanggal: HARI, fakturNo: "F-31", alasan: "Harga naik", baris: [{ id: b.minta, jumlah: 2, nilai: 500_000, ket: "Ada" }] })); const dilihat = (await tingkat(b.id)).tingkat.dasar;
    await q("INSERT INTO group_permission (group_id, permission_key) VALUES ('atas', 'umum.bayar')"); await tolak(post("atas", "umum", "putusGanti", { id: g, putusan: "bayar", buktiNo: "B-30" }), 409, /persetujuan ulang/); await tolak(post("atas", "umum", "langkahBeli", { id: b.id, langkah: "tolak", ket: "Mahal", dilihat }), 409, /uang sendiri/);
    await ok(post("atas", "umum", "putusGanti", { id: g, putusan: "tolak", ket: "Harganya berubah" })); await ok(post("atas", "umum", "langkahBeli", { id: b.id, langkah: "tolak", ket: "Mahal", dilihat })); await q("DELETE FROM group_permission WHERE group_id = 'atas' AND permission_key = 'umum.bayar'");
    // Peminta yang juga penyetuju harus beralasan, seperti penyusunnya; satu yang mendesak tidak menaikkan batas untuk yang lain.
    await q("INSERT INTO group_permission (group_id, permission_key) VALUES ('ani', 'umum.setuju_atas')"); const c = await beli("ani", 5000, { jenis: "lain", nama: "Jam dinding" }), lihat = (await tingkat(c.id)).tingkat.dasar;
    await tolak(post("ani", "umum", "langkahBeli", { id: c.id, langkah: "setuju", dilihat: lihat }), 409, /meminta pembelian ini/); await ok(post("ani", "umum", "langkahBeli", { id: c.id, langkah: "setuju", dilihat: lihat, ket: "Tidak ada penyetuju lain hari ini" })); await q("DELETE FROM group_permission WHERE group_id = 'ani'");
    const m = [minta({ jenis: "lain", nama: "Pompa air", mendesak: "Banjir" }), minta({ jenis: "lain", nama: "Karpet" })], i = id(); for (const x of m) await ok(post("budi", "saya", "minta", x)); await ok(post("ga", "umum", "beli", { id: i, tawaran: [{ pemasok: "D", harga: 2_000_000 }], pilih: 0, minta: m.map((x) => ({ id: x.id, nilai: 1_000_000 })) })); assert.equal((await tingkat(i)).mendesak, false);
});

test("permintaan beberapa aset selesai sesudah semua unitnya diterima; yang rusak selagi menunggu tetap rusak; yang hilang tidak lagi ditagih", { skip }, async () => {
    const x = [await aset("Kipas A", { kelompok: "lainnya" }), await aset("Kipas B", { kelompok: "lainnya" })], m = minta({ jenis: "aset", nama: "Kipas", jumlah: 2, satuan: "unit" }); await ok(post("budi", "saya", "minta", m)); const serah = (asetIds: unknown) => post("ga", "umum", "langkahMinta", { id: m.id, langkah: "serah", asetIds });
    await tolak(serah([x[0].id]), 400, /Pilih 2 aset/); await tolak(serah([x[0].id, x[0].id]), 400, /Pilih 2 aset/); await tolak(serah([x[0].id, id()]), 404, /./); assert.equal(await nyata("SELECT count(*) FROM umum_pegang WHERE minta_id = $1", [m.id]), 0, "gagal satu, tidak ada yang tercatat diserahkan");
    await ok(serah(x.map((y) => y.id))); const p = (await q("SELECT id FROM umum_pegang WHERE minta_id = $1 ORDER BY urut", [m.id])).map((y) => y.id as string); await ok(post("budi", "saya", "jawabSerah", { id: p[0], jawab: "terima" })); assert.equal(await statusMinta(m.id), "diserahkan");
    await ok(post("ga", "umum", "lapor", { id: id(), asetId: x[1].id, gejala: "Baling patah", berhenti: true })); await ok(post("budi", "saya", "jawabSerah", { id: p[1], jawab: "terima" })); assert.equal(await statusMinta(m.id), "selesai"); assert.equal((await q("SELECT kondisi FROM umum_aset WHERE id = $1", [x[1].id]))[0].kondisi, "rusak");
    const masih = async () => (await ok(get("hrd", "karyawan", `bagian=profil&id=${O.budi}`))).sisa.barang, n = await masih(), l = id(); await ok(post("ga", "umum", "lepas", { id: l, asetId: x[1].id, cara: "hilang", alasan: "Tidak ditemukan" })); await ok(post("atas", "umum", "putusLepas", { id: l, putusan: "setuju" })); await ok(post("ga", "umum", "putusLepas", { id: l, putusan: "selesai", dokumen: "BA-2" })); assert.equal(await masih(), n - 1);
});

test("unit pengganti sesudah penerima menolak tetap menutup permintaannya", { skip }, async () => {
    const x = [await aset("Kipas Ganti 1"), await aset("Kipas Ganti 2"), await aset("Kipas Ganti 3"), await aset("Kipas Ganti 4")], m = minta({ jenis: "aset", nama: "Kipas", jumlah: 2, satuan: "unit" }); await ok(post("budi", "saya", "minta", m)); await ok(post("ga", "umum", "langkahMinta", { id: m.id, langkah: "serah", asetIds: [x[0].id, x[1].id] }));
    const p = async (i: number) => (await q("SELECT id, minta_id FROM umum_pegang WHERE aset_id = $1 AND status = 'menunggu'", [x[i].id]))[0], serah = (i: number) => post("ga", "umum", "serahkan", { id: id(), asetId: x[i].id, keId: O.budi, kondisi: "baik" });
    await ok(serah(3)); assert.equal((await p(3)).minta_id, null, "yang belum ditolak tidak perlu pengganti"); await ok(post("budi", "saya", "jawabSerah", { id: (await p(0)).id, jawab: "terima" })); await ok(post("budi", "saya", "jawabSerah", { id: (await p(1)).id, jawab: "tolak", ket: "Mati" })); assert.equal(await statusMinta(m.id), "diserahkan");
    await ok(serah(2)); const ganti = await p(2); assert.equal(ganti.minta_id, m.id); await ok(post("budi", "saya", "jawabSerah", { id: ganti.id, jawab: "terima" })); assert.equal(await statusMinta(m.id), "selesai");
});

test("kilometer dan catatan yang salah ketik bisa dibetulkan petugas, dan nota yang dibatalkan bisa dicatat ulang", { skip }, async () => {
    const x = await aset("Pikap Contoh", { kelompok: "kendaraan", kendaraanId: 2 }), cek = (buruk?: string) => CEK_AWAL.map((c) => ({ nama: c.nama, baik: c.nama !== buruk, ket: c.nama === buruk ? "Tidak pakem" : "" })), catat = (km: number | null, b: object = {}, f?: typeof NOTA) => { const i = id(); return post("ga", "umum", "kendaraan", { id: i, asetId: x.id, tanggal: HARI, jenis: "cek", km, cek: cek(), ...b }, f).then((r) => ({ ...r, i })); };
    const awal = (await ok(catat(120_000))).i, salah = (await ok(catat(1_201_000))).i; await tolak(catat(120_200), 409, /minta petugas umum/); await tolak(post("setuju", "umum", "betulkanKm", { untuk: "catat", id: salah, km: 120_100, ket: "x" }), 403, /izin/);
    await tolak(post("ga", "umum", "betulkanKm", { untuk: "catat", id: salah, km: 120_100 }), 400, /alasan/); await ok(post("ga", "umum", "betulkanKm", { untuk: "catat", id: salah, km: 120_100, ket: "Kelebihan satu angka" })); await ok(catat(120_200));
    let d = await ok(get("ga", "umum", `bagian=rinci&id=${x.id}`)); assert.equal(d.kmAkhir, 120_200); assert.ok(d.jejak.some((j: { ket: string }) => /1\.201\.000 menjadi 120\.100/.test(j.ket)), JSON.stringify(d.jejak[0]));
    // Ban dan serah terima.
    const ban = await aset("Ban Pikap", { kelompok: "ban" }); await ok(post("ga", "umum", "ban", { asetId: ban.id, indukId: x.id, km: 120_200 })); await tolak(post("ga", "umum", "betulkanKm", { untuk: "ban", id: ban.id, km: 120_201, ket: "x" }), 409, /lebih besar/); await ok(post("ga", "umum", "betulkanKm", { untuk: "ban", id: ban.id, km: 120_150, ket: "Salah baca" })); assert.equal(await nyata("SELECT km_pasang FROM umum_aset WHERE id = $1", [ban.id]), 120_150);
    const s = id(); await ok(post("ga", "umum", "serahkan", { id: s, asetId: x.id, keId: O.budi, kondisi: "baik", km: 999_999, bbm: "Penuh" })); await terima("budi"); await tolak(catat(120_300), 409, /lebih kecil/); await ok(post("ga", "umum", "betulkanKm", { untuk: "serah", id: s, km: 120_250, ket: "Salah ketik" })); await ok(catat(120_300)); assert.ok(awal);
    // Pemeriksaan yang dibatalkan tidak lagi menentukan boleh berangkat, tetapi kondisinya tetap menunggu dibetulkan.
    const nota = { jenis: "bbm", km: 120_400, liter: 10, harga: 10_000, nilai: 100_000, notaNo: "SPBU-9", cek: undefined, sendiri: true }, bbm = (km = 120_400) => post("budi", "saya", "kendaraan", { id: id(), asetId: x.id, tanggal: HARI, ...nota, km }, NOTA); await ok(bbm());
    d = await ok(get("ga", "umum", `bagian=rinci&id=${x.id}`)); const b1 = d.catatan.find((c: { jenis: string }) => c.jenis === "bbm"), uangnya = async () => (await q("SELECT id, status, putus_ket FROM umum_ganti WHERE catat_id = $1", [b1.id]))[0]; await tolak(bbm(), 409, /sudah dicatat/);
    await tolak(post("ga", "umum", "batalCatat", { id: b1.id }), 400, /alasan/); await ok(post("ga", "umum", "batalCatat", { id: b1.id, ket: "Notanya milik kendaraan lain" })); await ok(post("ga", "umum", "batalCatat", { id: b1.id, ket: "Notanya milik kendaraan lain" })); const g = await uangnya(); assert.equal(g.status, "ditolak"); assert.match(g.putus_ket, /dibatalkan/);
    d = await ok(get("ga", "umum", `bagian=rinci&id=${x.id}`)); assert.deepEqual([d.kmAkhir, d.biaya.bbm, d.catatan.find((c: { id: string }) => c.id === b1.id).batalKet], [120_300, 0, "Notanya milik kendaraan lain"]); await ok(bbm(120_350));
    const dua = (await q("SELECT g.id, g.catat_id FROM umum_ganti g JOIN umum_kendaraan k ON k.id = g.catat_id WHERE k.aset_id = $1 AND g.status = 'diajukan'", [x.id]))[0]; await ok(post("finance", "umum", "putusGanti", { id: dua.id, putusan: "bayar", buktiNo: "K-9" })); await tolak(post("ga", "umum", "batalCatat", { id: dua.catat_id, ket: "x" }), 409, /sudah diganti/);
    const buruk = await ok(catat(120_400, { cek: cek("Rem") })); assert.equal(buruk.layak, false); const halangan = async () => (await ok(get("ga", "umum", `bagian=rinci&id=${x.id}`))).halangan;
    // Yang ditahan hanya lepas lewat pemeriksaan baru, walau perbaikannya sudah selesai.
    await tolak(post("ga", "umum", "batalCatat", { id: buruk.i, ket: "Salah kendaraan" }), 409, /hasil yang baru/); const rusak = (await q("SELECT id FROM umum_rusak WHERE aset_id = $1 AND status = 'dilapor'", [x.id]))[0].id; await ok(post("ga", "umum", "langkahRusak", { id: rusak, langkah: "tangani", pelaksana: "Bengkel Contoh" })); await ok(post("ga", "umum", "langkahRusak", { id: rusak, langkah: "selesai", sebab: "Kampas habis", tindakan: "Ganti kampas", kondisi: "baik" }));
    assert.match(await halangan(), /./); await tolak(post("ga", "umum", "batalCatat", { id: buruk.i, ket: "Sudah diperbaiki" }), 409, /hasil yang baru/); await ok(post("ga", "umum", "betulkanKm", { untuk: "catat", id: buruk.i, km: 120_390, ket: "Salah baca" })); await ok(catat(120_410)); assert.equal(await halangan(), null);
    // Dibandingkan juga dengan catatan lain pada hari yang sama, menurut urutan dicatatnya.
    await tolak(post("ga", "umum", "betulkanKm", { untuk: "catat", id: buruk.i, km: 12_039, ket: "x" }), 409, /lebih kecil/); await tolak(post("ga", "umum", "betulkanKm", { untuk: "catat", id: buruk.i, km: 120_411, ket: "x" }), 409, /lebih besar/);
    // Kilometer yang salah saat ban dilepas.
    await ok(post("ga", "umum", "ban", { asetId: ban.id, indukId: null, km: 1_204_100 })); assert.equal(await nyata("SELECT km_total FROM umum_aset WHERE id = $1", [ban.id]), 1_083_950); await tolak(post("ga", "umum", "betulkanKm", { untuk: "ban", id: ban.id, km: 120_150, ket: "Layar lama" }), 409, /baru saja berubah/); await ok(post("ga", "umum", "betulkanKm", { untuk: "tempuh", id: ban.id, km: 260, ket: "Kelebihan nol" })); assert.equal(await nyata("SELECT km_total FROM umum_aset WHERE id = $1", [ban.id]), 260); await tolak(post("ga", "umum", "betulkanKm", { untuk: "tempuh", id: x.id, km: 1, ket: "x" }), 404, /./);
});

test("kiriman ulang dengan isi berbeda ditolak, dan nomor sesudah 999 tidak terpotong", { skip }, async () => {
    const k = await barang("Lakban", 10), g = { id: id(), barangId: k, jenis: "masuk", jumlah: 1, ket: "Dari toko" }; await ok(post("ga", "umum", "gerak", g)); await ok(post("ga", "umum", "gerak", g)); await tolak(post("ga", "umum", "gerak", { ...g, jumlah: 9 }), 409, /./); await tolak(post("ga", "umum", "gerak", { ...g, id: id(), jumlah: 0.001 }), 400, /./); assert.equal(await sisa(k), 11);
    const kosong = await barang("Isolasi", 0), m = minta({ barangId: kosong, satuan: "rim" }); await ok(post("ani", "saya", "minta", m)); await tolak(post("ga", "umum", "barang", { id: kosong, nama: "Isolasi", jenis: "habis", satuan: "rim", aktif: false }), 409, /Masih diminta/);
    await q("UPDATE umum_minta SET nomor = $2 WHERE id = $1", [m.id, `PB-${Y}-999`]); await q("UPDATE umum_aset SET kode = 'AST-9999' WHERE id = (SELECT id FROM umum_aset ORDER BY kode DESC LIMIT 1)");
    for (const n of [1000, 1001]) assert.equal((await ok(post("ani", "saya", "minta", minta()))).nomor, `PB-${Y}-${n}`); assert.deepEqual([(await aset("Rak A")).kode, (await aset("Rak B")).kode], ["AST-10000", "AST-10001"]);
});

test("Q500: hitungan aset tidak bisa ditutup sebelum semuanya dihitung dan tidak mengubah data asetnya", { skip }, async () => {
    const h = id(), r = await ok(post("ga", "umum", "bukaHitung", { id: h, judul: "Hitung uji", lokasi: "" })); await tolak(post("ga", "umum", "bukaHitung", { id: id(), judul: "Lagi", lokasi: "Kantor" }), 409, /belum ditutup/); const d = await ok(get("ga", "umum", `bagian=hitungan&id=${h}`)); assert.equal(d.rows.length, r.jumlah); assert.ok(d.rows.every((x: { kode: string }) => x.kode));
    await tolak(post("ga", "umum", "tutupHitung", { id: h }), 409, /belum dihitung/); const sebelum = JSON.stringify(await q("SELECT id, kondisi, lokasi FROM umum_aset ORDER BY id")); await tolak(post("ga", "umum", "catatHitung", { hitungId: h, asetId: d.rows[0].id, hasil: "tiada" }), 400, /keterangannya/);
    for (const [i, x] of d.rows.entries()) await ok(post("ga", "umum", "catatHitung", { hitungId: h, asetId: x.id, hasil: i ? "ada" : "tiada", ket: i ? "" : "Tidak ada di tempatnya" })); await ok(post("ga", "umum", "catatHitung", { hitungId: h, temuan: { nama: "Kipas angin", lokasi: "Gudang", ket: "" } })); await ok(post("ga", "umum", "tutupHitung", { id: h }));
    await tolak(post("ga", "umum", "catatHitung", { hitungId: h, asetId: d.rows[0].id, hasil: "ada" }), 409, /sudah ditutup/); assert.equal(JSON.stringify(await q("SELECT id, kondisi, lokasi FROM umum_aset ORDER BY id")), sebelum); const s = (await ok(get("ga", "umum", "bagian=hitung"))).rows[0]; assert.deepEqual([s.sudah, s.beda, s.temuan], [r.jumlah, 1, 1]);
    assert.ok((await ok(get("ga", "umum", `bagian=rinci&id=${d.rows[0].id}`))).jejak.some((j: { ket: string }) => /tidak ditemukan/.test(j.ket)));
});

test("catatan tidak bisa dihapus atau diubah oleh aplikasi, dan karyawan yang punya catatan tidak bisa digabung", { skip }, async () => {
    for (const s of ["DELETE FROM umum_gerak", "UPDATE umum_gerak SET jumlah = 0", "UPDATE umum_jejak SET ket = 'x'", "DELETE FROM umum_aset", "UPDATE umum_berkas SET nama = 'x'"]) await assert.rejects(terbatas.query(s), /permission denied/, s);
    // Tanpa masa kerja dan tugas, yang tersisa hanya catatan barangnya.
    const lepas = id(); await q("INSERT INTO hr.karyawan (id, nomor, nama, no_hp, dibuat_nama, dibuat_pada, diubah_pada) VALUES ($1, '000099', 'LEPAS CONTOH', '08110000099', 'UJI', now(), now())", [lepas]); const k = await barang("Map", 5); await ok(post("ga", "umum", "gerak", { id: id(), barangId: k, jenis: "keluar", jumlah: 1, karyawanId: lepas }));
    await tolak(post("hrd", "karyawan", "gabungkan", { dari: lepas, ke: O.budi, alasan: "Orang yang sama" }), 409, /sudah punya catatan/);
    assert.ok((await ok(get("ga", "umum", `bagian=rinci&id=${RUSAK}`))).jejak.length > 3);
});
