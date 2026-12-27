/* Uji Postgres EVALUASI (AM040_DATABASE_URL, bukan produksi) Karyawan dan Halaman Saya. Dua SKEMA SEKALI-PAKAI: tabel public disalin (LIKE), dan `hr` dari migrasi 0084 yang namanya diganti di tiap kueri; keduanya di-DROP di akhir.
 * Route ASLI, sesi Better Auth dipalsukan, tidak ada panggilan jaringan. Semua nama dan nomor di sini karangan.
 * Yang dijaga: data pribadi, dokumen, surat, dan pengaduan hanya terbuka untuk yang berhak; tidak ada yang memutus atau membetulkan tentang dirinya; kiriman ulang tidak menggandakan; dan orang yang keluar tidak lagi dihitung. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { buangPeran, buatPeran, migrasiUji } from "./uji-peran.ts";
import * as XLSX from "xlsx";
import { hariKerja } from "../kalender-kerja.ts";
import { geser } from "./aturan.ts";
import type { Karyawan } from "./dasar.ts";

const PG_URL = process.env.AM040_DATABASE_URL ?? "", skip = PG_URL ? false : "AM040_DATABASE_URL tidak di-set (Postgres evaluasi lokal AM-040)";
const acak = randomUUID().slice(0, 8), skema = `uji_hrd_${acak}`, HR = `uji_hr_${acak}`, PERAN = `uji_peran_${acak}`;
const TABEL = ["user", "session", "user_group", "group_permission", "branch", "kontrol_audit_log", "permission_audit_log", "app_setting", "accurate_employee", "sales_profile", "sales_invoice", "incentive_payments", "ao_control_daily", "jks_master", "customer", "kasus", "kalender_kerja", "kirim_perjalanan", "kirim_kendaraan", "super_ai_panduan"];
// Kode aplikasi menyebut skema `hr` apa adanya; di sini namanya diarahkan ke skema sekali pakai.
const arah = (t: string) => t.replace(/"hr"\./g, `"${HR}".`).replace(/\bhr\./g, `${HR}.`).replace(/\bSCHEMA (IF NOT EXISTS )?hr\b/g, `SCHEMA $1${HR}`), asli = pg.Client.prototype.query as (...a: unknown[]) => unknown;
pg.Client.prototype.query = function (this: pg.Client, q: unknown, ...sisa: unknown[]) { return asli.call(this, typeof q === "string" ? arah(q) : q && typeof (q as { text?: unknown }).text === "string" ? Object.assign(q, { text: arah((q as { text: string }).text) }) : q, ...sisa); } as typeof pg.Client.prototype.query;

type Obj = Record<string, unknown>;
type J = { kode: number; error?: string } & Record<string, ReturnType<JSON["parse"]>>;
type Rute = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
let admin: pg.Pool, pool: pg.Pool, hrd: Rute, saya: Rute, berkas: typeof import("../../app/api/karyawan/berkas/[id]/route.ts"), surat: typeof import("../../app/api/karyawan/surat/[id]/route.ts"), rekap: typeof import("../../app/api/karyawan/rekap/route.ts"), absen: typeof import("./absen.ts"), hitung: typeof import("./hitung.ts"), sesi: { id: string; name: string } | null = null;
const q = async (s: string, v: unknown[] = []) => (await pool.query(s, v)).rows, id = randomUUID;
const HARI = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar" }).format(new Date()), hari = (n: number) => geser(HARI, n), THN = HARI.slice(0, 4);
const bungkus = async (r: Response): Promise<J> => ({ ...await r.json(), kode: r.status }), sebagai = (u: string) => { sesi = { id: u, name: u.toUpperCase() }; };
const get = async (u: string, kueri: string) => { sebagai(u); return bungkus(await hrd.GET(new Request(`http://app.test/api/karyawan?${kueri}`))); }, getSaya = async (u: string, kueri = "") => { sebagai(u); return bungkus(await saya.GET(new Request(`http://app.test/api/saya?${kueri}`))); };
const kirim = (r: () => Rute, alamat: string) => async (u: string, aksi: string, b: object = {}, f?: { nama: string; isi: Buffer }) => {
    sebagai(u); const isi = JSON.stringify({ aksi, ...b });
    if (!f) return bungkus(await r().POST(new Request(alamat, { method: "POST", headers: { "content-type": "application/json" }, body: isi })));
    const fd = new FormData(); fd.set("data", isi); fd.set("berkas", new File([new Uint8Array(f.isi)], f.nama)); return bungkus(await r().POST(new Request(alamat, { method: "POST", body: fd })));
};
const post = kirim(() => hrd, "http://app.test/api/karyawan"), postSaya = kirim(() => saya, "http://app.test/api/saya");
const ok = async (p: Promise<J>) => { const r = await p; assert.equal(r.kode, 200, r.error); return r; }, tolak = async (p: Promise<J>, kode: number, pesan: RegExp) => { const r = await p; assert.equal(r.kode, kode, JSON.stringify(r).slice(0, 300)); assert.match(r.error ?? "", pesan); };
const buka = async (u: string, r: { GET: (q: Request, p: { params: Promise<{ id: string }> }) => Promise<Response> }, x: string, kueri = "") => { sebagai(u); return r.GET(new Request(`http://app.test/x${kueri}`), { params: Promise.resolve({ id: x }) }); };
const PDF = Buffer.from("%PDF-1.4\n%uji\n"), O: Record<string, string> = {}, orang = async (k: string) => (await q(`SELECT id, nomor, nama, no_hp AS "noHp", user_id AS "userId", nomor_mesin AS "nomorMesin", pribadi, diubah_pada AS "diubahPada" FROM hr.karyawan WHERE id = $1`, [O[k]]))[0] as Karyawan;
const ubah = async (u: string, k: string, x: object) => { const p = await orang(k); return post(u, "ubah", { id: p.id, nama: p.nama, noHp: p.noHp, userId: p.userId, nomorMesin: p.nomorMesin, versi: new Date(p.diubahPada).toISOString(), ...x }); };
/** Lima hari kerja berurutan di tahun yang sama, sedikitnya 20 hari lagi. */
const KERJA = (() => { for (let a = 20; ; a++) { const h: string[] = []; for (let t = hari(a); h.length < 5; t = geser(t, 1)) if (hariKerja(t) && new Date(`${t}T00:00:00Z`).getUTCDay() !== 0) h.push(t); if (h[0].slice(0, 4) === h[4].slice(0, 4)) return h; } })(), TK = Number(KERJA[0].slice(0, 4));

before(async () => {
    if (!PG_URL) return;
    admin = new pg.Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${skema}`);
    for (const t of TABEL) {
        await admin.query(`CREATE TABLE ${skema}."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING INDEXES)`);
        for (const { k } of (await admin.query(`SELECT column_name k FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_nullable = 'NO' AND column_default IS NULL`, [skema, t])).rows) await admin.query(`ALTER TABLE ${skema}."${t}" ALTER COLUMN "${k}" DROP NOT NULL`).catch(() => {});
    }
    const w = new URL(PG_URL); w.searchParams.set("options", `-c search_path=${skema}`);
    await buatPeran(admin, skema, PERAN); const wa = new URL(PG_URL); wa.searchParams.set("options", `-c search_path=${skema} -c role=${PERAN}`); // rute berjalan dengan hak aplikasi
    pool = new pg.Pool({ connectionString: w.toString(), max: 3 });
    for (const f of ["0084_karyawan", "0084_karyawan", "0085_gaji", "0086_kinerja_rekrutmen_pelatihan", "0087_urusan_umum", "0088_pemasok_dokumen_ruangan"]) await pool.query(await migrasiUji(f, PERAN)); // 0084 dua kali: bisa diulang. 0085 dan 0086: Halaman Saya membaca insentif, penilaian, dan materi belajarnya
    await q(`INSERT INTO branch (id, name, default_branch, suspended) VALUES (1, 'Divisi A', false, false), (2, 'Divisi B', false, false)`);
    for (const [u, ...izin] of [["hrd", "karyawan.kelola", "karyawan.atur"], ["hrdpribadi", "karyawan.kelola", "karyawan.pribadi"], ["lihat", "karyawan.lihat"], ["absensi", "karyawan.hadir"], ["absensi2", "karyawan.hadir"], ["terima", "karyawan.aduan"], ["terima2", "karyawan.aduan"], ["spv"], ["sales"], ["luar", "order.view"]]) {
        await q(`INSERT INTO "user" (id, name, email, role, "createdAt") VALUES ($1, upper($1), $1 || '@uji.invalid', 'staff', now())`, [u]); await q(`INSERT INTO user_group (user_id, group_id) VALUES ($1, $1)`, [u]);
        for (const k of izin) await q(`INSERT INTO group_permission (group_id, permission_key) VALUES ($1, $2)`, [u, k]);
    }
    await q(`INSERT INTO accurate_employee (id, number, name, suspended, branch_id) VALUES (1, 'S-01', 'SARI CONTOH_ S-01', false, 1), (2, 'S-02', 'SARI CONTOH_ S-02', false, 2), (3, 'S-03', 'BUDI UJI', true, 1), (4, 'OFF-1', 'OFFICE_ OFF-1', false, 1), (5, 'K-09', 'SUPRI CONTOH', false, 1)`);
    await q(`INSERT INTO sales_profile (id, user_id, sales_code) VALUES ('p1', 'sales', 'S-01'), ('p2', 'spv', 'K-09')`);
    Object.assign(process.env, { DATABASE_URL: wa.toString(), NODE_ENV: "development" });
    (globalThis as Record<string, unknown>).AsyncLocalStorage ??= AsyncLocalStorage;
    const { auth } = await import("../auth.ts");
    Object.defineProperty(auth.api, "getSession", { configurable: true, value: async () => (sesi ? { user: { ...sesi, role: "staff", email: `${sesi.id}@uji.invalid` }, session: { id: "s" } } : null) });
    globalThis.fetch = (async (u: string | URL) => { throw new Error(`uji tidak boleh keluar: ${String(u)}`); }) as typeof fetch;
    [hrd, saya, berkas, surat, rekap, absen, hitung] = [await import("../../app/api/karyawan/route.ts"), await import("../../app/api/saya/route.ts"), await import("../../app/api/karyawan/berkas/[id]/route.ts"), await import("../../app/api/karyawan/surat/[id]/route.ts"), await import("../../app/api/karyawan/rekap/route.ts"), await import("./absen.ts"), await import("./hitung.ts")];
});
after(async () => { if (!PG_URL) return; await (await import("../db.ts")).pool?.end?.(); await pool.end(); await admin.query(`DROP SCHEMA ${skema} CASCADE`); await admin.query(`DROP SCHEMA IF EXISTS ${HR} CASCADE`); await buangPeran(admin, PERAN); await admin.end(); });

test("izin: tanpa izin HRD layar Karyawan tertutup, Halaman Saya tetap terbuka, dan tiap petugas hanya punya tindakannya", { skip }, async () => {
    await tolak(get("luar", "bagian=karyawan"), 403, /belum diberi izin/); await tolak(get("terima", "bagian=karyawan"), 403, /belum diberi izin melihat/);
    const s = await ok(getSaya("luar")); assert.equal(s.karyawan, null); assert.deepEqual(s.pekerjaan, []);
    await tolak(postSaya("luar", "absen", { id: id(), arah: "masuk", pada: new Date().toISOString(), kirim: new Date().toISOString() }), 409, /belum dihubungkan/);
    await tolak(post("lihat", "daftarkan", { id: id(), nama: "X" }), 403, /petugas HRD/); await tolak(post("hrd", "betulkan", {}), 403, /petugas kehadiran/); await tolak(post("hrd", "pribadi", {}), 403, /Data pribadi/); await tolak(post("absensi", "setelan", {}), 403, /mengatur/);
    await tolak(post("hrd", "tidak_ada"), 400, /tidak dikenal/); await tolak(get("lihat", "bagian=surat"), 403, /petugas HRD/); assert.equal((await ok(get("lihat", "jumlah=1"))).jumlah, 0);
});

test("Q343, Q344, Q353: kode bernama sama dikelompokkan sebagai usulan, kode kantor dipisah, dan pendaftaran tidak menggandakan", { skip }, async () => {
    const c = await ok(get("hrd", "bagian=cocokkan")), sari = c.kelompok.find((k: Obj) => (k.kode as Obj[]).length === 2);
    assert.deepEqual([c.kelompok.length, sari.nama, sari.kode.map((k: Obj) => k.kode), sari.akun.map((x: Obj) => x.id), c.bukanNama.map((k: Obj) => k.kode)], [3, "Sari Contoh", ["S-01", "S-02"], ["sales"], ["OFF-1"]]);
    assert.ok(!c.akunLain.some((x: Obj) => x.id === "sales") && c.akunLain.some((x: Obj) => x.id === "hrd"));
    Object.assign(O, { sari: id(), supri: id(), hana: id(), ari: id() });
    const isi = { orang: [{ id: O.supri, nama: "Supri Contoh", userId: "spv", kode: ["K-09"] }, { id: O.sari, nama: "Sari Contoh", userId: "sales", kode: ["S-01", "S-02"] }] };
    assert.equal((await ok(post("hrd", "daftarkanBanyak", isi))).jumlah, 2); assert.equal((await ok(post("hrd", "daftarkanBanyak", isi))).jumlah, 2);
    assert.deepEqual((await q(`SELECT nomor, nama FROM hr.karyawan ORDER BY nomor`)).map((r) => [r.nomor, r.nama]), [["000001", "Supri Contoh"], ["000002", "Sari Contoh"]]);
    // Satu yang bermasalah membatalkan seluruh kiriman.
    await tolak(post("hrd", "daftarkanBanyak", { orang: [{ id: id(), nama: "Budi Uji", kode: ["S-03"] }, { id: id(), nama: "Lain", kode: ["S-01"] }] }), 409, /sudah milik Sari Contoh/); assert.equal((await q(`SELECT count(*)::int n FROM hr.karyawan`))[0].n, 2);
    await ok(post("hrd", "daftarkan", { id: O.hana, nama: "Hana Petugas", noHp: "081200000000", userId: "hrd" })); await ok(post("hrd", "daftarkan", { id: O.ari, nama: "Ari Gudang" })); await tolak(post("hrd", "daftarkan", { id: id(), nama: "Dobel", userId: "hrd" }), 409, /sudah dipakai karyawan Hana/);
    await tolak(post("hrd", "kode", { kode: ["OFF-1"] }), 400, /alasan/); await ok(post("hrd", "kode", { kode: ["OFF-1"], alasan: "Kode kantor" })); await tolak(post("hrd", "kode", { kode: ["S-02"], karyawanId: O.ari }), 409, /sekarang milik Sari/); await tolak(post("hrd", "kode", { kode: ["ZZZ"], karyawanId: O.ari }), 400, /tidak ditemukan/);
    // Pendaftaran dobel hanya digabung bila yang ditutup belum punya catatan.
    const dobel = id(); await ok(post("hrd", "daftarkan", { id: dobel, nama: "Sari Contoh" })); assert.equal((await ok(get("hrd", "bagian=cocokkan"))).ganda.length, 1);
    await tolak(post("hrd", "gabungkan", { dari: dobel, ke: O.sari }), 400, /memastikan/); await ok(post("hrd", "gabungkan", { dari: dobel, ke: O.sari, alasan: "KTP sama" })); await tolak(get("hrd", `bagian=profil&id=${dobel}`), 404, /tidak ditemukan/); assert.equal((await ok(get("hrd", "bagian=cocokkan"))).ganda.length, 0);
});

test("Q347-Q349, Q357: susunan, atasan, pindah jabatan membuka daftar pekerjaan, dan salah catat dibatalkan tanpa menghapus", { skip }, async () => {
    const [sales, gudang, jSpv, jSales, jGudang] = [id(), id(), id(), id(), id()]; Object.assign(O, { bSales: sales, bGudang: gudang, jSpv, jSales, jGudang });
    await ok(post("hrd", "bagian", { id: sales, nama: "Penjualan" })); await ok(post("hrd", "bagian", { id: gudang, nama: "Gudang" })); await tolak(post("hrd", "bagian", { id: id(), nama: "GUDANG" }), 409, /sudah ada/);
    for (const [j, nama, b, tingkat, posisi, minimalHadir] of [[jSpv, "Supervisor", sales, 3, 1, 0], [jSales, "Salesman", sales, 5, 3, 1], [jGudang, "Staf Gudang", gudang, 5, 2, 1]]) await ok(post("hrd", "jabatan", { id: j, nama, bagianId: b, tingkat, posisi, minimalHadir }));
    for (const [k, ikatan, sampai] of [["supri", "tetap", null], ["sari", "kontrak", hari(20)], ["hana", "tetap", null], ["ari", "harian", null]] as const) await ok(post("hrd", "mulaiMasa", { id: id(), karyawanId: O[k], ikatan, mulai: hari(-800), ikatanSampai: sampai }));
    await tolak(post("hrd", "mulaiMasa", { id: id(), karyawanId: O.ari, ikatan: "kontrak", mulai: hari(-10) }), 400, /tanggal berakhirnya kontrak/i);
    const t = (k: string, j: string, x: object = {}) => ({ id: id(), karyawanId: O[k], jenis: "utama", jabatanId: j, mulai: hari(-700), alasan: "Data awal", ...x });
    await ok(post("hrd", "tugas", t("supri", jSpv, { divisi: ["Divisi A", "Divisi B"] }))); await ok(post("hrd", "tugas", t("sari", jSales, { atasanId: O.supri, divisi: ["Divisi A"] }))); await tolak(post("hrd", "tugas", t("supri", jSpv, { atasanId: O.sari, mulai: hari(-600) })), 400, /berada di bawah/);
    await ok(post("hrd", "tugas", t("ari", jGudang))); await tolak(post("hrd", "tugas", t("ari", jSales, { jenis: "sementara", mulai: hari(-5) })), 400, /tanggal selesai/); await tolak(post("hrd", "jabatan", { id: jGudang, nama: "Staf Gudang", bagianId: gudang, tingkat: 5, posisi: 2, minimalHadir: 1, aktif: false }), 409, /masih dipegang/);
    const pindah = t("ari", jSales, { mulai: hari(-3), alasan: "Pindah ke penjualan", atasanId: O.supri }); assert.equal((await ok(post("hrd", "tugas", pindah))).rangkaian, true); assert.equal((await ok(post("hrd", "tugas", pindah))).kode, 200);
    let p = await ok(get("lihat", `bagian=profil&id=${O.ari}`)); assert.deepEqual([p.tugas.length, p.tugas[1].selesai, p.rangkaian[0].jenis, p.pribadi, p.berkas], [2, hari(-4), "mutasi", null, null]);
    // Pekerjaan atasan baru langsung menunjuk akun supervisornya, dan muncul di Halaman Saya miliknya.
    const s = await ok(getSaya("spv")), butir = s.pekerjaan[0].butir; assert.ok(butir.length > 0 && butir.every((b: Obj) => b.pjId === "spv")); assert.equal((await ok(getSaya("spv", "jumlah=1"))).pekerjaan, butir.length);
    await tolak(postSaya("sales", "butir", { id: butir[0].id, hasil: "selesai" }), 404, /tidak ditemukan/); await tolak(postSaya("spv", "butir", { id: butir[0].id, hasil: "tidak_perlu" }), 400, /kenapa/); await ok(postSaya("spv", "butir", { id: butir[0].id, hasil: "selesai" })); await tolak(postSaya("spv", "butir", { id: butir[0].id, hasil: null }), 409, /Minta HRD/);
    await tolak(post("hrd", "tutupRangkaian", { id: p.rangkaian[0].id }), 409, /belum ditandai/);
    await ok(post("hrd", "batalTugas", { id: pindah.id, alasan: "Salah orang" })); await ok(post("hrd", "tutupRangkaian", { id: p.rangkaian[0].id, batal: true, alasan: "Tidak jadi pindah" }));
    p = await ok(get("hrd", `bagian=profil&id=${O.ari}`)); assert.deepEqual(p.tugas.map((x: Obj) => [x.selesai, x.batalAlasan]), [[null, "Salah orang"], [null, ""]]);
    const u = await ok(get("lihat", "bagian=susunan")); assert.deepEqual(u.jabatan.map((j: Obj) => [j.nama, j.terisi, j.kosong]), [["Supervisor", 1, 0], ["Salesman", 1, 2], ["Staf Gudang", 1, 1]]); assert.equal(u.orang.find((x: Obj) => x.id === O.supri).bawahan, 1);
    const k = await ok(get("lihat", "bagian=karyawan")); assert.deepEqual([k.rows.length, k.belumCocok, k.ingat.map((x: Obj) => [x.nama, x.judul, x.sisa, x.batas])], [4, 1, [["Sari Contoh", "kontrak", 20, 30]]]);
});

test("Q351, Q352, Q432: data pribadi dan dokumen hanya untuk pemiliknya dan pemegang izinnya, termasuk catatan perubahannya", { skip }, async () => {
    let p = await ok(get("hrdpribadi", `bagian=profil&id=${O.sari}`));
    await tolak(post("hrdpribadi", "pribadi", { id: O.sari, versi: p.karyawan.versi, pribadi: { ktp: "123" } }), 400, /16 angka/); await ok(post("hrdpribadi", "pribadi", { id: O.sari, versi: p.karyawan.versi, pribadi: { ktp: "0000000000000001", alamat: "Jalan Contoh 1" } })); await tolak(post("hrdpribadi", "pribadi", { id: O.sari, versi: p.karyawan.versi, pribadi: {} }), 409, /baru saja berubah/);
    const dok = id(); await tolak(post("hrdpribadi", "berkas", { id: id(), karyawanId: O.sari, jenis: "kontrak", judul: "Kontrak" }, { nama: "a.exe", isi: Buffer.from("MZ") }), 400, /PDF, JPG, atau PNG/); await ok(post("hrdpribadi", "berkas", { id: dok, karyawanId: O.sari, jenis: "kontrak", judul: "Kontrak 1", berlakuSampai: hari(5) }, { nama: "kontrak.pdf", isi: PDF }));
    p = await ok(get("hrdpribadi", `bagian=profil&id=${O.sari}`)); assert.equal(p.pribadi.ktp, "0000000000000001"); assert.ok(p.jejak.some((x: Obj) => x.jenis === "pribadi") && p.jejak.some((x: Obj) => x.jenis === "berkas"));
    const biasa = await ok(get("hrd", `bagian=profil&id=${O.sari}`)); assert.deepEqual([biasa.pribadi, biasa.berkas], [null, null]); assert.ok(!biasa.jejak.some((x: Obj) => x.pribadi) && !JSON.stringify(biasa).includes("0000000000000001"));
    assert.ok(!(await ok(get("hrd", "bagian=karyawan"))).ingat.some((x: Obj) => x.jenis === "berkas") && (await ok(get("hrdpribadi", "bagian=karyawan"))).ingat.some((x: Obj) => x.jenis === "berkas"));
    for (const [u, kode] of [["sales", 200], ["hrdpribadi", 200], ["hrd", 404], ["spv", 404], ["luar", 404]] as const) assert.equal((await buka(u, berkas, dok)).status, kode, u);
    const r = await buka("sales", berkas, dok); assert.deepEqual([r.headers.get("content-type"), r.headers.get("x-content-type-options"), Buffer.from(await r.arrayBuffer()).equals(PDF)], ["application/pdf", "nosniff", true]);
    const s = await ok(getSaya("sales")); assert.deepEqual([s.karyawan.jabatan, s.karyawan.atasan, s.pribadi.alamat, s.berkas.length], ["Salesman", "Supri Contoh", "Jalan Contoh 1", 1]);
    // Diganti: yang lama tidak lagi terbuka untuk pemiliknya.
    const baru = id(); await ok(post("hrdpribadi", "berkas", { id: baru, karyawanId: O.sari, jenis: "kontrak", judul: "Kontrak 2", ganti: dok }, { nama: "b.pdf", isi: PDF })); assert.equal((await buka("sales", berkas, dok)).status, 404); assert.equal((await buka("hrdpribadi", berkas, dok)).status, 200);
});

const KANTOR = { nama: "Kantor Contoh", lat: -5, lng: 119, radiusM: 100 };
test("Q360-Q362: absen di kantor dan lapangan, kiriman ulang, dan absen yang tersimpan saat tidak ada sinyal", { skip }, async () => {
    const k = await orang("sari"), a = { id: "sales", nama: "SALES" }, jam = (t: string, j: string) => new Date(`${t}T${j}:00+08:00`), T = hari(-2), isi = (arah: string, d: Date, x: object = {}) => ({ id: id(), arah, pada: d.toISOString(), kirim: d.toISOString(), ...x });
    const tekan = async (x: ReturnType<typeof isi>, d: Date) => await absen.absen(x, k, a, d) as Obj & { galat?: { error: string } };
    assert.equal((await tekan(isi("masuk", jam(T, "07:50"), { lat: -5, lng: 119 }), jam(T, "07:50"))).lokasi, "Titik kantor belum diatur");
    const s = (await ok(get("hrd", "bagian=atur"))).setelan; await tolak(post("hrd", "setelan", { ...s, kantor: [{ ...KANTOR, radiusM: 5 }] }), 400, /20 sampai 2.000/); await ok(post("hrd", "setelan", { ...s, kantor: [KANTOR], jatahCuti: 12, cutiBulanMulai: 12 })); await tolak(post("hrd", "setelan", { ...s, kantor: [KANTOR] }), 409, /baru saja berubah/);
    const pola = id(); await ok(post("absensi", "pola", { id: pola, nama: "Kantor", toleransi: 10, jam: [...Array(6).fill({ masuk: "08:00", pulang: "17:00" }), null] })); await ok(post("absensi", "pakaiPola", { id: id(), lingkup: "semua", polaId: pola, mulai: hari(-400) })); await tolak(post("absensi", "pola", { id: pola, nama: "Kantor", toleransi: 0, jam: [...Array(6).fill({ masuk: "08:00", pulang: "17:00" }), null] }), 409, /sudah dipakai/);
    const Y = hari(-1), pagi = isi("masuk", jam(Y, "07:55"), { lat: -5.0001, lng: 119, akurasi: 12 }); assert.equal((await tekan(pagi, jam(Y, "07:55"))).lokasi, "Kantor Contoh"); assert.equal((await tekan(pagi, jam(Y, "07:56"))).id, pagi.id); assert.match((await tekan(isi("masuk", jam(Y, "08:10"), { lat: -5, lng: 119 }), jam(Y, "08:10"))).galat!.error, /sudah absen masuk pukul 07\.55/);
    assert.match((await tekan(isi("pulang", jam(Y, "16:00"), { lat: -5.2, lng: 119 }), jam(Y, "16:00"))).galat!.error, /di luar kantor/); assert.equal((await tekan(isi("pulang", jam(Y, "16:00"), { lat: -5.2, lng: 119, kegiatan: "Kunjungan toko" }), jam(Y, "16:00"))).lokasi, "Di luar kantor"); assert.equal((await tekan(isi("pulang", jam(Y, "17:05")), jam(Y, "17:05"))).lokasi, "Lokasi tidak terbaca");
    // Ponselnya lebih cepat 20 menit dan baru terkirim dua jam kemudian: jam kerjanya tetap 07.45 yang sebenarnya.
    const o = await orang("supri"), lama = { id: id(), arah: "masuk", pada: jam(Y, "08:05").toISOString(), kirim: jam(Y, "10:05").toISOString(), luring: true, lat: -5, lng: 119 }, r = await absen.absen(lama, o, { id: "spv", nama: "SPV" }, jam(Y, "09:45")) as Obj; assert.equal(r.pada, jam(Y, "07:45").toISOString());
    assert.equal((await absen.absen(lama, o, { id: "spv", nama: "SPV" }, jam(hari(5), "08:00")) as Obj).id, lama.id, "yang sudah tersimpan tetap dijawab tersimpan walau dikirim ulang sesudah tiga hari");
    assert.match(((await absen.absen({ ...lama, id: id(), pada: jam(hari(-9), "08:00").toISOString() }, o, { id: "spv", nama: "SPV" }, jam(Y, "09:45"))) as { galat: { error: string } }).galat.error, /tiga hari/);
    const h = (await hitung.hitungKehadiran({ dari: Y, sampai: Y, orang: [O.sari, O.supri, O.ari], titik: true, kini: jam(HARI, "13:00") })), milik = (x: string) => h.find((y) => y.karyawanId === O[x])!;
    assert.deepEqual([milik("sari").masuk?.toISOString(), milik("sari").pulang?.toISOString(), milik("sari").janggal.map((j) => j.jenis)], [jam(Y, "07:55").toISOString(), jam(Y, "17:05").toISOString(), ["tanpa_lokasi", "dobel"]]); assert.deepEqual(milik("supri").janggal.map((j) => j.jenis), ["jam_beda", "tanpa_pulang"]); assert.deepEqual([milik("supri").catatan[0].susulan, milik("sari").catatan[0].susulan], [jam(Y, "09:45").toISOString(), null]); assert.equal(milik("ari").masuk, null);
});

test("Q363, Q365, Q367: pembetulan hanya oleh petugas dan bukan untuk dirinya; yang janggal hilang sesudah dijelaskan; laporan mesin tidak menggandakan", { skip }, async () => {
    const Y = hari(-1); await tolak(postSaya("sales", "betulkan", { id: id() }), 400, /tidak dikenal/);
    await tolak(post("absensi", "betulkan", { id: id(), karyawanId: O.supri, tanggal: Y, arah: "pulang", jam: "17:00" }), 400, /dasar pembetulan/); const b = { id: id(), karyawanId: O.supri, tanggal: Y, arah: "pulang", jam: "17:00", catatan: "Dilihat satpam" }; await tolak(post("absensi", "betulkan", { ...b, id: id(), jam: "06:00" }), 400, /lebih awal daripada jam masuknya, 07\.45/); await ok(post("absensi", "betulkan", b)); await ok(post("absensi", "betulkan", b)); await tolak(post("absensi", "betulkan", { ...b, arah: "masuk" }), 409, /./); await tolak(post("absensi", "betulkan", { ...b, catatan: "Dasar lain" }), 409, /./);
    assert.equal((await q(`SELECT count(*)::int n FROM hr.hadir WHERE karyawan_id = $1 AND arah = 'pulang'`, [O.supri]))[0].n, 1);
    const p = await orang("ari"); await ok(post("hrd", "ubah", { id: O.ari, nama: p.nama, noHp: p.noHp, userId: "absensi", nomorMesin: "0077", versi: p.diubahPada.toISOString() })); await tolak(ubah("hrd", "supri", { nomorMesin: "77" }), 409, /sudah dipakai Ari/); await tolak(post("absensi", "betulkan", { ...b, id: id(), karyawanId: O.ari }), 403, /petugas lain/); await tolak(post("absensi", "tanya", { id: id(), karyawanId: O.ari, tanggal: Y, jenis: "dobel", catatan: "x" }), 403, /petugas lain/);
    const janggal = async () => (await ok(get("absensi", `bagian=hadir&tanggal=${Y}`))).janggal.filter((j: Obj) => j.karyawanId === O.supri && j.tanggal === Y).map((j: Obj) => j.jenis); assert.deepEqual(await janggal(), ["jam_beda"]);
    await tolak(post("absensi", "tanya", { id: id(), karyawanId: O.supri, tanggal: Y, jenis: "lompat", catatan: "x" }), 409, /baru saja berubah/); await ok(post("absensi", "tanya", { id: id(), karyawanId: O.supri, tanggal: Y, jenis: "jam_beda", catatan: "Jam ponsel sudah dibetulkan" })); assert.deepEqual(await janggal(), []);
    const wb = XLSX.utils.book_new(), dmy = (t: string) => t.split("-").reverse().join("/"); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["PIN", "Nama", "Waktu"], ["77", "ARI", `${dmy(Y)} 07:58`], ["77", "ARI", `${dmy(Y)} 17:02`], ["99", "TIDAK DIKENAL", `${dmy(Y)} 08:00`]]), "Log");
    const f = { nama: "log.xlsx", isi: XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer }, lihat = await ok(post("absensi2", "mesin", {}, f)); assert.deepEqual([lihat.disimpan, lihat.orang, lihat.catatan, lihat.asing.map((x: Obj) => x.pin)], [false, 1, 2, ["99"]]); assert.equal((await q(`SELECT count(*)::int n FROM hr.hadir WHERE sumber = 'mesin'`))[0].n, 0);
    assert.equal((await ok(post("absensi2", "mesin", { simpan: true }, f))).baru, 2); assert.equal((await ok(post("absensi2", "mesin", { simpan: true }, f))).baru, 0);
    const csv = await ok(post("absensi2", "mesin", { simpan: true }, { nama: "log.csv", isi: Buffer.from(`PIN,Nama,Waktu\n0077,ARI,${dmy(Y)} 07:58\n0077,ARI,${dmy(Y)} 17:02\n`) })); assert.deepEqual([csv.dari, csv.sampai, csv.catatan, csv.baru], [Y, Y, 2, 0], "CSV yang isinya sama tidak menambah catatan dan tanggalnya tidak tertukar");
    // Absen mesin milik pengunggahnya sendiri tidak pernah ikut tersimpan, baru maupun bacaan ulang.
    await tolak(post("absensi", "mesin", { simpan: true }, f), 400, /hanya memuat absen Anda sendiri/); assert.deepEqual((({ orang, catatan, sendiri }) => [orang, catatan, sendiri])(await ok(post("absensi", "mesin", {}, f))), [0, 0, 2]);
    // Jam kerjanya keliru, lalu dibetulkan menjadi shift malam: laporan yang sama dibaca ulang dan bacaan lamanya tidak dipakai lagi.
    const [A, B, C] = [hari(-12), hari(-11), hari(-10)], malamnya = id(), log = { nama: "malam.csv", isi: Buffer.from(`PIN,Waktu\n77,${dmy(A)} 21:55\n77,${dmy(B)} 06:02\n77,${dmy(B)} 06:04\n77,${dmy(B)} 21:58\n77,${dmy(C)} 06:01\n`) }, baca = async () => (await hitung.hitungKehadiran({ dari: A, sampai: C, orang: [O.ari], kini: new Date() })).map((h) => [h.tanggal, h.masuk?.toISOString() ?? null, h.pulang?.toISOString() ?? null]), w = (t: string, j: string) => new Date(`${t}T${j}:00+08:00`).toISOString();
    const pertama = await ok(post("absensi2", "mesin", { simpan: true }, log)); assert.equal(pertama.tanpaJadwal, 0); assert.deepEqual((await baca())[1], [B, w(B, "06:02"), w(B, "21:58")]);
    await ok(post("absensi", "pola", { id: malamnya, nama: "Malam", toleransi: 10, jam: Array(7).fill({ masuk: "22:00", pulang: "06:00" }) })); await tolak(post("absensi", "pakaiPola", { id: id(), lingkup: "orang", lingkupId: O.ari, polaId: malamnya, mulai: A, selesai: B }), 403, /petugas lain/);
    await q(`INSERT INTO hr.pakai_pola (id, lingkup, lingkup_id, pola_id, mulai, selesai, alasan, oleh_nama, pada) VALUES ($1, 'orang', $2, $3, $4, $5, 'Uji', 'UJI', now())`, [id(), O.ari, malamnya, A, B]);
    assert.ok((await ok(post("absensi2", "mesin", { simpan: true }, log))).baru > 0); assert.deepEqual(await baca(), [[A, w(A, "21:55"), w(B, "06:04")], [B, w(B, "21:58"), w(C, "06:01")], [C, null, null]]); assert.equal((await ok(post("absensi2", "mesin", { simpan: true }, log))).baru, 0);
    const ulang = await q(`SELECT keterangan, oleh_nama AS oleh FROM hr.jejak WHERE karyawan_id = $1 AND keterangan LIKE 'Laporan mesin dibaca ulang%'`, [O.ari]); assert.equal(ulang.length, 1); assert.equal(ulang[0].oleh, "ABSENSI2"); assert.match(ulang[0].keterangan, new RegExp(`dari masuk ${dmy(C)} menjadi pulang ${dmy(B)}`)); assert.match(ulang[0].keterangan, new RegExp(`06.02 WITA, dari masuk ${dmy(B)} menjadi tidak dipakai`));
    // Ketukan yang dilewati lalu dipakai lagi juga tercatat, dan memasukkannya sekali lagi tidak menambah apa pun.
    const satu = { nama: "satu.csv", isi: Buffer.from(`PIN,Waktu\n77,${dmy(B)} 06:02\n`) }; assert.equal((await ok(post("absensi2", "mesin", { simpan: true }, satu))).baru, 1); assert.equal((await ok(post("absensi2", "mesin", { simpan: true }, satu))).baru, 0);
    assert.equal((await q(`SELECT count(*)::int n FROM hr.jejak WHERE karyawan_id = $1 AND keterangan LIKE $2`, [O.ari, `%06.02 WITA, dari tidak dipakai menjadi pulang ${dmy(A)}`]))[0].n, 1);
    sebagai("lihat"); const bulan = Y.slice(0, 7), r = await bungkus(await rekap.GET(new Request(`http://app.test/x?bulan=${bulan}`))); assert.equal(r.rows.length, 4); assert.ok(r.rows.find((x: Obj) => x.id === O.ari).hadir >= 1); const x = await rekap.GET(new Request(`http://app.test/x?bulan=${bulan}&unduh=1`)); assert.equal(Buffer.from(await x.arrayBuffer()).subarray(0, 2).toString(), "PK");
});

test("Q356, Q368-Q370: cuti lewat atasan lalu HRD, jatahnya dihitung dari hari kerja, dan lampiran sakit tidak terbuka untuk atasan", { skip }, async () => {
    const cuti = { id: id(), jenis: "cuti", dari: KERJA[0], sampai: KERJA[4], alasan: "Acara keluarga" }, r = await ok(postSaya("sales", "ajukan", cuti)); assert.deepEqual([r.status, r.hari, r.atasan], ["atasan", 5, "Supri Contoh"]); assert.equal((await ok(postSaya("sales", "ajukan", cuti))).nomor, r.nomor);
    await tolak(postSaya("sales", "ajukan", { ...cuti, sampai: KERJA[3] }), 409, new RegExp(`isi sebelumnya, nomor ${r.nomor}`));
    await tolak(postSaya("sales", "ajukan", { ...cuti, id: id(), dari: KERJA[4], sampai: KERJA[4] }), 409, new RegExp(r.nomor)); await tolak(postSaya("sales", "ajukan", { ...cuti, id: id(), dari: hari(-3), sampai: hari(-3) }), 400, /sebelum tanggalnya/);
    assert.deepEqual((({ jatah, menunggu, sisa }) => [jatah, menunggu, sisa])((await ok(get("hrd", `bagian=profil&id=${O.sari}`))).saldo ?? { jatah: 0, menunggu: 0, sisa: 0 }), TK === Number(THN) ? [12, 5, 7] : [12, 0, 12]);
    const m = await ok(getSaya("spv")); assert.deepEqual([m.menunggu.length, m.dampak[cuti.id].orang, m.dampak[cuti.id].paling.sisa, m.dampak[cuti.id].minimal, m.tim.map((x: Obj) => x.nama)], [1, 1, 0, 1, ["Sari Contoh"]]);
    await tolak(postSaya("luar", "putus", { id: cuti.id, langkah: "setuju_atasan" }), 404, /tidak ditemukan/); await tolak(postSaya("sales", "putus", { id: cuti.id, langkah: "setuju_atasan" }), 409, /./); await ok(postSaya("spv", "putus", { id: cuti.id, langkah: "setuju_atasan" })); await tolak(postSaya("spv", "putus", { id: cuti.id, langkah: "setuju_hrd" }), 409, /./);
    assert.equal((await ok(get("hrd", "jumlah=1"))).ajuan, 1); await ok(post("hrd", "putus", { id: cuti.id, langkah: "setuju_hrd" })); await ok(post("hrd", "putus", { id: cuti.id, langkah: "setuju_hrd" })); assert.equal((await q(`SELECT count(*)::int n FROM hr.ajuan_event WHERE ajuan_id = $1`, [cuti.id]))[0].n, 3);
    // Rekapnya sama dengan jatah yang terpakai walau rentangnya melewati Minggu atau libur nasional.
    assert.equal((await hitung.hitungKehadiran({ dari: cuti.dari, sampai: cuti.sampai, orang: [O.sari], kini: new Date(`${cuti.sampai}T23:00:00+08:00`) })).filter((h) => h.status === "cuti").length, r.hari);
    // Melebihi sisa ditolak; jatah tambahan hanya dari HRD dan bukan untuk dirinya.
    await ok(post("hrd", "cuti", { id: id(), karyawanId: O.sari, tahun: TK, hari: -7, alasan: "Koreksi awal" })); await tolak(postSaya("sales", "ajukan", { ...cuti, id: id(), dari: geser(KERJA[4], 1), sampai: geser(KERJA[4], 7) }), 409, /tinggal 0 hari/); await tolak(post("hrd", "cuti", { id: id(), karyawanId: O.hana, tahun: TK, hari: 3, alasan: "Tambah" }), 403, /petugas lain/);
    // Tanpa atasan berakun langsung ke HRD; menyetujui pengajuan sendiri harus beralasan.
    const sendiri = await ok(postSaya("hrd", "ajukan", { ...cuti, id: id() })); assert.equal(sendiri.status, "hrd"); await tolak(post("hrd", "putus", { id: sendiri.id, langkah: "setuju_hrd" }), 409, /alasan/i); await ok(post("hrd", "putus", { id: sendiri.id, langkah: "setuju_hrd", catatan: "Petugas lain sedang cuti" }));
    const sakit = await ok(postSaya("sales", "ajukan", { id: id(), jenis: "sakit", dari: KERJA[0] > hari(14) ? hari(7) : KERJA[0], sampai: hari(9), alasan: "Demam" }, { nama: "surat.pdf", isi: PDF }));
    for (const [u, kode] of [["sales", 200], ["hrd", 200], ["spv", 404], ["lihat", 404]] as const) assert.equal((await buka(u, berkas, sakit.id as string, "?lampiran=1")).status, kode, u);
    await tolak(postSaya("spv", "putus", { id: sakit.id, langkah: "tolak" }), 409, /./); await ok(postSaya("spv", "putus", { id: sakit.id, langkah: "tolak", catatan: "Tanggalnya keliru" })); const terlihat = async (u: string) => JSON.stringify(await ok(get(u, "bagian=ajuan&semua=1"))).includes("Tanggalnya keliru"); assert.deepEqual([await terlihat("hrd"), await terlihat("lihat")], [true, false], "catatan keputusan sakit bisa menyebut penyakitnya");
});

test("Q356, Q370, Q371: lembur dilaporkan hasilnya, dan perubahan data pribadi hanya diterapkan yang berizin", { skip }, async () => {
    const l = { id: id(), jenis: "lembur", dari: hari(-1), mulai: "17:00", selesai: "20:00", pekerjaan: "Hitung stok", sebab: "tambahan", alasan: "Tutup bulan" }, sebab = Object.keys((await import("./aturan.ts")).SEBAB_LEMBUR)[0];
    await ok(postSaya("sales", "ajukan", { ...l, sebab })); await ok(postSaya("spv", "putus", { id: l.id, langkah: "setuju_atasan" })); await ok(post("hrd", "putus", { id: l.id, langkah: "setuju_hrd" })); await tolak(postSaya("sales", "putus", { id: l.id, langkah: "lapor" }), 400, /hasil pekerjaan/); await ok(postSaya("sales", "putus", { id: l.id, langkah: "lapor", mulai: "17:00", selesai: "19:30", hasil: "Selesai dihitung" }));
    assert.equal((await ok(getSaya("spv", "jumlah=1"))).ajuan, 1); await ok(postSaya("spv", "putus", { id: l.id, langkah: "terima" })); sebagai("hrd"); const r = await bungkus(await rekap.GET(new Request(`http://app.test/x?bulan=${hari(-1).slice(0, 7)}`))); assert.deepEqual([r.rows.find((x: Obj) => x.id === O.sari).lembur, r.sebabLembur[0].menit, r.sebabLembur[0].bagian], [150, 150, "Penjualan"]);
    const d = { id: id(), jenis: "data", alasan: "Pindah rumah", noHp: "081211112222", pribadi: { alamat: "Jalan Baru 2" } }; await tolak(postSaya("sales", "ajukan", { ...d, noHp: "", pribadi: { alamat: "Jalan Contoh 1" } }), 400, /Belum ada yang berubah/); assert.equal((await ok(postSaya("sales", "ajukan", d))).status, "hrd");
    await tolak(post("hrd", "putus", { id: d.id, langkah: "setuju_hrd" }), 403, /alamat/); assert.equal((await orang("sari")).noHp, ""); await ok(post("hrdpribadi", "putus", { id: d.id, langkah: "setuju_hrd" })); const k = await orang("sari"); assert.deepEqual([k.noHp, k.pribadi.alamat, k.pribadi.ktp], ["081211112222", "Jalan Baru 2", "0000000000000001"]); await tolak(post("hrd", "putus", { id: d.id, langkah: "batal", catatan: "x" }), 409, /sudah diubah/);
    assert.ok(!JSON.stringify(await ok(get("lihat", "bagian=ajuan&semua=1"))).includes("Jalan Baru 2"), "usulan data pribadi tidak terbaca tanpa izinnya");
    O.tono = id(); await ok(post("hrd", "daftarkan", { id: O.tono, nama: "Tono Tanpa Akun" })); const w = { ...l, id: id(), sebab }, lapor = { langkah: "lapor", mulai: "17:00", selesai: "18:00", hasil: "Selesai" }; assert.equal((await ok(post("hrd", "ajukan", { ...w, karyawanId: O.tono }))).status, "hrd"); await ok(post("hrd", "putus", { id: w.id, langkah: "setuju_hrd" })); await ok(post("hrd", "putus", { id: w.id, ...lapor })); await ok(post("hrd", "putus", { id: w.id, langkah: "terima" }));
    const y = { ...w, id: id() }; await ok(postSaya("sales", "ajukan", y)); await ok(postSaya("spv", "putus", { id: y.id, langkah: "setuju_atasan" })); await ok(post("hrd", "putus", { id: y.id, langkah: "setuju_hrd" })); await tolak(post("hrd", "putus", { id: y.id, ...lapor }), 409, /yang mengerjakannya/);
});

test("Q355: surat dari contoh, bernomor urut saat terbit, dan hanya yang terbit terbuka untuk orangnya", { skip }, async () => {
    const c = await ok(get("hrd", `bagian=rancang&jenis=keterangan&karyawanId=${O.sari}`)); assert.match(c.isi, /Sari Contoh/); assert.match(c.isi, /Salesman/); assert.ok(c.kurang.length >= 1);
    const s = { id: id(), jenis: "keterangan", karyawanId: O.sari, judul: c.judul, isi: c.isi, tanggal: HARI }; let v = (await ok(post("hrd", "surat", s))).versi; await tolak(post("hrd", "terbitkan", { id: s.id, versi: v }), 409, /masih memuat \{isi\}/);
    v = (await ok(post("hrd", "surat", { ...s, isi: c.isi.replace("{isi}", "Surat ini untuk keperluan bank."), versi: v }))).versi; await tolak(post("hrd", "terbitkan", { id: s.id, versi: v }), 409, /nama perusahaan/);
    const t = (await ok(get("hrd", "bagian=atur"))).setelan; await ok(post("hrd", "setelan", { ...t, kop: { perusahaan: "PT Contoh Uji", alamat: "Jalan Uji 1", kota: "Kota Uji", penanda: "Direktur Uji", jabatan: "Direktur" } }));
    assert.equal((await buka("sales", surat, s.id)).status, 404); assert.equal((await buka("hrd", surat, s.id)).status, 200); const n = (await ok(post("hrd", "terbitkan", { id: s.id, versi: v }))).nomor; assert.match(n, new RegExp(`^001/HRD/[IVX]+/${THN}$`)); assert.equal((await ok(post("hrd", "terbitkan", { id: s.id, versi: v }))).nomor, n); await tolak(post("hrd", "surat", { ...s, versi: v }), 409, /berubah/);
    const pdf = await buka("sales", surat, s.id); assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), "%PDF-"); assert.equal((await buka("spv", surat, s.id)).status, 404); assert.equal((await ok(getSaya("sales"))).surat[0].nomor, n);
    const p = { id: id(), jenis: "peringatan", karyawanId: O.sari, judul: "Surat Peringatan", isi: "Peringatan pertama.", tanggal: HARI }, vp = (await ok(post("hrd", "surat", p))).versi; await tolak(post("hrd", "terbitkan", { id: p.id, versi: vp }), 400, /pemeriksaan yang sudah disahkan/); assert.match((await ok(post("hrd", "terbitkan", { id: p.id, versi: vp, dasar: "Berita acara 1" }))).nomor, /^002\//);
    await ok(post("hrd", "batalSurat", { id: s.id, alasan: "Salah nama bank" })); assert.equal((await buka("sales", surat, s.id)).status, 404);
});

test("Q438: pengaduan hanya terbaca pelapor dan penerima yang dipilih, dan tidak meninggalkan catatan di data karyawan", { skip }, async () => {
    const s = await ok(getSaya("sales")); assert.deepEqual(s.penerima.map((x: Obj) => x.id), ["terima", "terima2"]); const x = { id: id(), kategori: "atasan", uraian: "RAHASIA SEKALI", penerimaId: "terima" }; await tolak(postSaya("sales", "aduan", { ...x, penerimaId: "hrd" }), 400, /tidak lagi menerima/); const n = (await ok(postSaya("sales", "aduan", x))).nomor; assert.equal((await ok(postSaya("sales", "aduan", x))).nomor, n); assert.match(n, new RegExp(`^PG-${THN}-[0-9]{5}$`));
    assert.equal((await ok(getSaya("terima", "bagian=aduan"))).rows[0].uraian, "RAHASIA SEKALI"); assert.equal((await ok(getSaya("terima", "jumlah=1"))).aduan, 1); assert.deepEqual((await ok(getSaya("terima2", "bagian=aduan"))).rows, []); await tolak(getSaya("hrd", "bagian=aduan"), 403, /tidak menerima/);
    for (const u of ["hrd", "hrdpribadi"]) for (const b of [`bagian=profil&id=${O.sari}`, "bagian=ajuan&semua=1", "bagian=karyawan"]) assert.ok(!/RAHASIA|PG-2|pengaduan/i.test(JSON.stringify(await ok(get(u, b)))), `${u} ${b}`);
    await tolak(postSaya("terima2", "tulisAduan", { id: id(), aduanId: x.id, catatan: "x" }), 404, /tidak ditemukan/); await tolak(postSaya("terima", "alihkanAduan", { id: x.id, penerimaId: "terima2" }), 404, /tidak ditemukan/); await ok(postSaya("terima", "tulisAduan", { id: id(), aduanId: x.id, catatan: "Sedang dipelajari" }));
    await ok(postSaya("sales", "alihkanAduan", { id: x.id, penerimaId: "terima2" })); assert.deepEqual((await ok(getSaya("terima", "bagian=aduan"))).rows, []); await ok(postSaya("terima2", "tulisAduan", { id: id(), aduanId: x.id, catatan: "Selesai", status: "selesai" })); assert.equal((await ok(postSaya("sales", "tulisAduan", { id: id(), aduanId: x.id, catatan: "Terulang lagi" }))).status, "diproses");
});

test("petugas HRD tidak bisa membuka data pribadi, lampiran, atau pengaduan lewat sambungan akun dan penggabungan", { skip }, async () => {
    const milik = async (u: string) => (await ok(getSaya(u))).aduan ?? [];
    await tolak(ubah("hrd", "sari", { userId: "hrd" }), 403, /petugas lain/); await tolak(ubah("hrdpribadi", "sari", { userId: "hrdpribadi" }), 403, /petugas lain/); await tolak(ubah("hrd", "hana", { userId: null }), 403, /petugas lain/); await tolak(ubah("hrd", "sari", { userId: "luar" }), 403, /data pribadi/);
    // Melepas akun tidak menambah hak siapa pun; menyambungkannya kembali perlu izin data pribadi. Pengaduan tetap milik akun yang menulisnya.
    await ok(ubah("hrd", "sari", { userId: null })); await tolak(ubah("hrd", "sari", { userId: "sales" }), 403, /data pribadi/); await ok(ubah("hrdpribadi", "sari", { userId: "luar" })); assert.deepEqual(await milik("luar"), []); const a = (await q(`SELECT id FROM hr.aduan`))[0].id; await tolak(postSaya("luar", "tulisAduan", { id: id(), aduanId: a, catatan: "x" }), 404, /tidak ditemukan/);
    await ok(ubah("hrdpribadi", "sari", { userId: "sales" })); assert.equal((await milik("sales")).length, 1);
    // Lampiran perubahan data biasanya KTP.
    const d = { id: id(), jenis: "data", alasan: "Ganti alamat", pribadi: { alamat: "Jalan Ketiga 3" } }; await ok(postSaya("sales", "ajukan", d, { nama: "ktp.pdf", isi: PDF })); for (const [u, kode] of [["sales", 200], ["hrdpribadi", 200], ["hrd", 404], ["spv", 404]] as const) assert.equal((await buka(u, berkas, d.id, "?lampiran=1")).status, kode, u);
    assert.deepEqual((await ok(get("hrd", "bagian=ajuan"))).rows.filter((r: Obj) => r.id === d.id).map((r: Obj) => [r.lampiran, (r.isi as Obj).lampiranTertutup]), [[false, true]]); await ok(postSaya("sales", "putus", { id: d.id, langkah: "batal" })); await tolak(post("hrd", "ajukan", { ...d, id: id(), karyawanId: O.sari }), 400, /langsung di profilnya/);
    // Penggabungan: data pribadi perlu izinnya, bukan untuk catatan sendiri, dan pengaduan ikut pindah tanpa disebut.
    const [lama, baru] = [id(), id()]; Object.assign(O, { lama, baru }); await ok(post("hrd", "daftarkan", { id: lama, nama: "Lia Contoh", userId: "luar" })); await ok(post("hrd", "daftarkan", { id: baru, nama: "Lia Contoh" })); await ok(postSaya("luar", "aduan", { id: id(), kategori: "atasan", uraian: "RAHASIA KEDUA", penerimaId: "terima" }));
    const g = { dari: lama, ke: baru, alasan: "Orang yang sama" }; await tolak(post("hrd", "gabungkan", { ...g, ke: O.hana }), 403, /petugas lain/); const cuti = id(); await ok(post("hrdpribadi", "pribadi", { id: lama, versi: new Date((await orang("lama")).diubahPada).toISOString(), pribadi: { alamat: "Jalan Lia" } })); await tolak(post("hrd", "gabungkan", g), 403, /data pribadi/);
    await ok(post("hrdpribadi", "gabungkan", g)); assert.deepEqual([(await q(`SELECT count(*)::int n FROM hr.aduan WHERE karyawan_id = $1`, [baru]))[0].n, (await milik("luar")).length, (await orang("baru")).pribadi], [1, 1, { alamat: "Jalan Lia" }]);
    O.lama = id(); await ok(post("hrd", "daftarkan", { id: O.lama, nama: "Lia Contoh" })); await ok(post("hrd", "cuti", { id: cuti, karyawanId: O.lama, tahun: TK, hari: 1, alasan: "Tambah" })); await tolak(post("hrdpribadi", "gabungkan", { dari: O.lama, ke: baru, alasan: "Sama" }), 409, /./);
    // Yang punya insentif di gaji juga tidak bisa ditutup: haknya akan tertinggal di data lama.
    const berhak = id(), gajian = id(); await ok(post("hrd", "daftarkan", { id: berhak, nama: "Mira Contoh" })); await q(`INSERT INTO hr.gaji_periode (id, bulan, absen_dari, absen_sampai, lembur_dari, lembur_sampai, bayar, oleh_nama, pada, diubah_pada) VALUES ($1, '2030-01', '2030-01-01', '2030-01-31', '2030-01-01', '2030-01-31', '2030-01-31', 'UJI', now(), now())`, [gajian]); await q(`INSERT INTO hr.insentif_hak (id, sales_code, sales_name, principle, branch, tahun, bulan, karyawan_id, periode_id, bruto, pph, cara, oleh_id, oleh_nama, pada) VALUES ($1, 'SPV:UJI', 'MIRA', '-', '-', 2030, 1, $2, $3, 1000, 25, 'penuh', 'x', 'UJI', now())`, [id(), berhak, gajian]); await tolak(post("hrdpribadi", "gabungkan", { dari: berhak, ke: baru, alasan: "Sama" }), 409, /catatan kerja/);
    await tolak(post("hrd", "daftarkan", { id: id(), nama: "A\u0000B" }), 400, /tidak terbaca/); for (const jenis of ["data ", " data"]) await tolak(post("hrd", "ajukan", { ...d, id: id(), jenis, karyawanId: O.sari }), 400, /langsung di profilnya/);
    // Kode salesman membuka insentifnya; tidak bisa dipasang ke diri sendiri, juga sesudah dilepas dari pemiliknya atau saat mendaftar.
    await tolak(post("hrd", "kode", { kode: ["S-03"], karyawanId: O.hana }), 403, /petugas lain/); await ok(post("hrd", "kode", { kode: ["S-02"], alasan: "Dilepas", pindah: true })); await tolak(post("hrd", "kode", { kode: ["S-02"], karyawanId: O.hana }), 403, /petugas lain/); await ok(post("hrd", "kode", { kode: ["S-02"], karyawanId: O.sari })); await tolak(post("hrdpribadi", "daftarkan", { id: id(), nama: "Petugas Contoh", userId: "hrdpribadi", kode: ["S-03"] }), 403, /petugas lain/);
    const pola = (await q(`SELECT id FROM hr.pola LIMIT 1`))[0].id; await tolak(post("hrd", "pakaiPola", { id: id(), lingkup: "orang", lingkupId: O.hana, polaId: pola, mulai: hari(-30), alasan: "x" }), 403, /petugas lain/); await tolak(ubah("hrd", "hana", { nomorMesin: "55" }), 403, /petugas lain/);
    // Kiriman ulang yang isinya sudah diganti tidak dijawab "tersimpan".
    const dok = { id: id(), karyawanId: O.sari, jenis: "sim", judul: "SIM C" }; await ok(post("hrdpribadi", "berkas", dok, { nama: "sim.pdf", isi: PDF })); await ok(post("hrdpribadi", "berkas", dok, { nama: "sim.pdf", isi: PDF })); await tolak(post("hrdpribadi", "berkas", dok, { nama: "sim.pdf", isi: Buffer.from("%PDF-1.4\n%lain\n") }), 409, /./); await ok(post("hrdpribadi", "tutupBerkas", { id: dok.id, alasan: "Uji" }));
    const baru2 = { id: id(), nama: "Dodi Contoh", kode: ["S-03"] }; await ok(post("hrd", "daftarkan", baru2)); await ok(post("hrd", "daftarkan", baru2)); await tolak(post("hrd", "daftarkan", { ...baru2, kode: [] }), 409, /./);
});

test("yang belum mulai bekerja tidak disebut sudah berakhir", { skip }, async () => {
    await ok(post("hrd", "mulaiMasa", { id: id(), karyawanId: O.baru, ikatan: "tetap", mulai: hari(5) })); const s = await ok(getSaya("luar")); assert.deepEqual([s.karyawan.bekerja, s.karyawan.akanMulai], [false, hari(5)]);
    await tolak(postSaya("luar", "absen", { id: id(), arah: "masuk", pada: new Date().toISOString(), kirim: new Date().toISOString(), lat: -5, lng: 119 }), 409, /baru mulai/); await tolak(postSaya("luar", "ajukan", { id: id(), jenis: "surat", alasan: "Keterangan kerja" }), 409, /baru mulai/);
});

test("Q358, Q359: karyawan keluar ditutup sekaligus dengan penugasannya, membuka daftar serah terima, dan menampilkan pekerjaan yang ditinggalkan", { skip }, async () => {
    await q(`INSERT INTO sales_invoice (id, number, customer_no, trans_date, total_amount, outstanding, salesman_id) VALUES (1, 'UJI-1', 'T-1', '01/12/2026', 500, 300, 1), (2, 'UJI-2', 'T-2', '01/12/2026', 500, 0, 1)`); await q(`INSERT INTO incentive_payments (id, sales_code, principle, period_year, period_month, total_incentive, payment_status) VALUES ('i1', 'S-01', 'P', 2026, 11, 750, 'belum'), ('i2', 'LAIN', 'P', 2026, 11, 999, 'lunas')`);
    const p = await ok(get("hrd", `bagian=profil&id=${O.sari}`)); assert.deepEqual([p.sisa.nota, p.sisa.nilai, p.sisa.insentif], [1, 300, 1]); assert.deepEqual((await ok(getSaya("sales"))).insentif.map((x: Obj) => x.nilai), [750]);
    await tolak(post("hrd", "akhiriMasa", { id: p.masa[0].id, selesai: hari(-1) }), 400, /sebabnya/); await ok(post("hrd", "akhiriMasa", { id: p.masa[0].id, selesai: hari(-1), sebab: "Mengundurkan diri" }));
    const x = await ok(get("hrd", `bagian=profil&id=${O.sari}`)); assert.deepEqual([x.tugas.filter((t: Obj) => !t.batalAlasan).map((t: Obj) => t.selesai), x.rangkaian[0].jenis], [[hari(-1)], "keluar"]); assert.ok(JSON.stringify(x.rangkaian).includes("Mengundurkan diri") && !JSON.stringify((await ok(getSaya("spv"))).pekerjaan).includes("Mengundurkan diri"), "sebab keluarnya tidak ikut ke petugas serah terima");
    sebagai("lihat"); const rk = await bungkus(await rekap.GET(new Request(`http://app.test/x?bulan=${hari(-1).slice(0, 7)}`))), ia = rk.rows.find((r: Obj) => r.id === O.sari); assert.deepEqual([ia.jabatan, ia.hadir >= 1], ["Salesman", true], "yang keluar bulan itu tetap ada di rekapnya");
    const k = (await ok(get("hrd", "bagian=karyawan"))).rows.find((r: Obj) => r.id === O.sari); assert.equal(k.bekerja, false);
    assert.ok(!(await ok(get("absensi", "bagian=hadir"))).hari.some((h: Obj) => h.karyawanId === O.sari)); await tolak(postSaya("sales", "absen", { id: id(), arah: "masuk", pada: new Date().toISOString(), kirim: new Date().toISOString(), lat: -5, lng: 119 }), 409, /sudah berakhir/); await tolak(postSaya("sales", "ajukan", { id: id(), jenis: "surat", alasan: "Paklaring" }), 409, /sudah berakhir/); await tolak(postSaya("spv", "absen", { id: id(), oleh: "sales", arah: "masuk", pada: new Date().toISOString(), kirim: new Date().toISOString() }), 401, /akun lain/);
    assert.equal((await ok(getSaya("sales"))).karyawan.bekerja, false); await tolak(post("hrd", "tugas", { id: id(), karyawanId: O.sari, jenis: "utama", jabatanId: O.jSales, mulai: HARI, alasan: "x" }), 409, /sudah keluar/);
    await ok(post("hrd", "mulaiMasa", { id: id(), karyawanId: O.sari, ikatan: "tetap", mulai: HARI })); assert.equal((await ok(get("hrd", "bagian=karyawan"))).rows.find((r: Obj) => r.id === O.sari).nomor, "000002", "nomor karyawannya tidak berubah saat bekerja kembali");
    // Atasan yang sudah keluar tidak lagi memutuskan; pengajuannya diputuskan HRD.
    await ok(post("hrd", "tugas", { id: id(), karyawanId: O.sari, jenis: "utama", jabatanId: O.jSales, mulai: HARI, atasanId: O.supri, alasan: "Bekerja kembali" })); let lusa = geser(KERJA[4], 10); while (!hariKerja(lusa) || new Date(`${lusa}T00:00:00Z`).getUTCDay() === 0) lusa = geser(lusa, 1); const z = { id: id(), jenis: "izin", dari: lusa, sampai: lusa, alasan: "Urusan keluarga" }; assert.equal((await ok(postSaya("sales", "ajukan", z))).status, "atasan"); assert.deepEqual((({ menunggu, tim }) => [menunggu.length, tim.length])(await ok(getSaya("spv"))), [1, 1]);
    const m = (await ok(get("hrd", `bagian=profil&id=${O.supri}`))).masa[0]; await ok(post("hrd", "akhiriMasa", { id: m.id, selesai: hari(-1), sebab: "Pensiun" })); assert.deepEqual((({ menunggu, tim }) => [menunggu.length, tim.length])(await ok(getSaya("spv"))), [0, 0], "atasan yang sudah keluar tidak lagi melihat timnya"); assert.equal((await ok(getSaya("spv", "jumlah=1"))).ajuan, 0); await tolak(postSaya("spv", "putus", { id: z.id, langkah: "setuju_atasan" }), 404, /tidak ditemukan/); await ok(post("hrd", "putus", { id: z.id, langkah: "setuju_atasan", catatan: "Atasannya sudah keluar" }));
});
