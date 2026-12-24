/*
 * Tujuan: Tindakan dari temuan Kinerja Sales (P1.4; owner Q70, Q71, Q1011): SPV/SM menetapkan tugas atau pendampingan dengan penanggung jawab, tenggat, dan tanggal tinjauan;
 *   penanggung jawab melapor; atasan meninjau dengan angka temuan saat dibuat dibanding sekarang.
 * Caller: app/api/form-kontrol/tindakan/route.ts, lib/beranda (lewat route). Dependensi: lib/db, ./analisis-sales, ./kpi-sales-db, form-kontrol/{scope,saran-stok}.
 * Main Functions: buatTindakan, daftarTindakan, jumlahTindakan, potretTindakan, ubahTindakan. Side Effects: INSERT/UPDATE tindakan_sales. Tidak memanggil Accurate.
 */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { bandingUkuran, periksaTindakan, TEKS_MAKS, TEKS_MIN, TENGGAT_MAKS, ukuranTemuan, type AksiTindakan, type Banding, type JenisTindakan, type Potret, type StatusTindakan } from "./analisis-sales";
import { periksaBukti } from "./kpi-sales";
import { kinerjaSales, rincianSales } from "./kpi-sales-db";
import { bolehMenugaskan, canAccessSales, stripRoleSuffix, type UserScope } from "./form-kontrol/scope";
import { tambahHari } from "./form-kontrol/saran-stok";
import type { GalatOrder } from "./order-cabang";

type Tolak = { galat: GalatOrder };
const tolak = (status: number, kode: string, error: string): Tolak => ({ galat: { status, kode, error } });
const daftar = (x: readonly string[]) => sql`${sql.param([...x])}::text[]`;
const tanggalSah = (t: string) => /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().startsWith(t);
export type Pelaku = { id: string; nama: string; scope: UserScope };

export type RiwayatPutaran = { putaran: number; tenggat: string; hasil: string; catatan: string; oleh: string; pada: string };
export type BarisTindakan = { id: string; salesCode: string; salesName: string; principle: string; jenis: JenisTindakan; temuan: string; judul: string; bukti: string; isi: string; picId: string; picNama: string; tenggat: string; tinjauMulai: string;
    angkaAwal: Potret | null; angkaAkhir: Potret | null; status: StatusTindakan; putaran: number; riwayat: RiwayatPutaran[]; hasil: string | null; hasilNama: string | null; putusan: "berhasil" | "belum_berhasil" | null; catatanTinjau: string | null; ditinjauNama: string | null;
    dibuatOleh: string; dibuatNama: string; /** Lewat tenggat dan belum dilaporkan. */ lewat: boolean; bolehLapor: boolean; bolehTinjau: boolean; banding: Banding | null };
const KOLOM = sql`t.id, t.sales_code AS "salesCode", t.sales_name AS "salesName", t.principle, t.jenis, t.temuan, t.judul, t.bukti, t.isi, t.pic_id AS "picId", t.pic_nama AS "picNama", to_char(t.tenggat, 'YYYY-MM-DD') AS tenggat, to_char(t.tinjau_mulai, 'YYYY-MM-DD') AS "tinjauMulai",
    t.angka_awal AS "angkaAwal", t.angka_akhir AS "angkaAkhir", t.status, t.putaran, t.riwayat, t.hasil, t.hasil_nama AS "hasilNama", t.putusan, t.catatan_tinjau AS "catatanTinjau", t.ditinjau_nama AS "ditinjauNama", t.dibuat_oleh AS "dibuatOleh", t.dibuat_nama AS "dibuatNama"`;

const atasan = (p: Pelaku, kode: string) => bolehMenugaskan(p.scope) && canAccessSales(p.scope, kode);
/** Atasan melihat tindakan timnya; Sales hanya tugas miliknya dan jadwal pendampingannya, tanpa bukti penilaian. */
const saring = (p: Pelaku) => (bolehMenugaskan(p.scope) ? (p.scope.allowedSalesCodes === null ? sql`true` : sql`(t.sales_code = ANY(${daftar(p.scope.allowedSalesCodes)}) OR t.pic_id = ${p.id})`)
    : sql`(t.pic_id = ${p.id} OR (t.jenis = 'pendampingan' AND t.sales_code = ANY(${daftar(p.scope.allowedSalesCodes ?? [])})))`);

function sajikan(r: BarisTindakan, p: Pelaku, hariIni: string): BarisTindakan {
    const a = atasan(p, r.salesCode), x = { ...r, lewat: r.status === "terbuka" && r.tenggat < hariIni, bolehLapor: periksaTindakan(r, "lapor", { id: p.id, atasan: a }) === null, bolehTinjau: a && (r.status === "dikerjakan" || r.status === "terbuka"),
        banding: r.angkaAkhir ? bandingUkuran(r.angkaAwal, r.angkaAkhir) : null };
    if (a) return x;
    const y = { ...x, bukti: "", temuan: "", angkaAwal: null, angkaAkhir: null, banding: null };
    // Pendampingan milik orang lain: Sales melihat jadwalnya saja, bukan judul temuan, laporan, dan putusan tentang dirinya.
    return r.picId === p.id ? y : { ...y, judul: r.temuan ? "Pendampingan lapangan" : r.judul, hasil: null, hasilNama: null, putusan: null, catatanTinjau: null, ditinjauNama: null, riwayat: [] };
}
/** Yang berjalan semuanya; yang sudah ditutup 60 hari terakhir. */
export async function daftarTindakan(p: Pelaku, hariIni: string, salesCode = ""): Promise<BarisTindakan[]> {
    const { rows } = await db.execute(sql`SELECT ${KOLOM} FROM tindakan_sales t WHERE ${saring(p)} AND (${salesCode === ""} OR t.sales_code = ${salesCode}) AND (t.status IN ('terbuka', 'dikerjakan') OR coalesce(t.ditinjau_pada, t.dibuat_pada) > now() - interval '60 days')
        ORDER BY (t.status IN ('terbuka', 'dikerjakan')) DESC, t.tenggat, t.dibuat_pada DESC LIMIT 500`);
    return (rows as BarisTindakan[]).map((r) => sajikan(r, p, hariIni));
}
/** Untuk Beranda: tugas saya yang jatuh tempo sampai besok, ditambah laporan yang menunggu tinjauan saya sebagai pembuatnya. */
export async function jumlahTindakan(p: Pelaku, hariIni: string): Promise<number> {
    return ((await db.execute(sql`SELECT count(*)::int AS n FROM tindakan_sales t WHERE (t.pic_id = ${p.id} AND t.status = 'terbuka' AND t.tenggat <= ${tambahHari(hariIni, 1)}::date) OR (t.dibuat_oleh = ${p.id} AND t.status = 'dikerjakan')`)).rows[0] as { n: number }).n;
}

/** Laju dan ukuran temuan sekarang. Sales tanpa data bulan ini = null. */
async function potret(salesCode: string, temuan: string, hariIni: string) {
    const k = await kinerjaSales([salesCode], hariIni), b = k.baris[0];
    if (!b) return null;
    // Rata-rata tim memerlukan seluruh Sales principal yang sama; hanya dihitung bila temuannya memang tentang itu.
    const lain = temuan === "tim" ? (await kinerjaSales(null, hariIni)).baris.filter((x) => x.principle === b.principle && x.salesCode !== salesCode && x.nyata.value > 0) : [];
    const r = temuan ? await rincianSales(b, lain.length ? lain.reduce((n, x) => n + x.nyata.value, 0) / lain.length : null, hariIni, k.fakturTanpaRincian) : null;
    return { baris: b, bukti: r?.bukti ?? null, angka: { periode: hariIni.slice(0, 7), laju: b.laju, ukuran: r ? ukuranTemuan(r.bukti, temuan) : null } satisfies Potret };
}

export type IsiTindakan = { salesCode: string; jenis: string; temuan: string; judul: string; isi: string; pic: string; tenggat: string; tinjauMulai: string };
export async function buatTindakan(d: IsiTindakan, p: Pelaku, hariIni: string): Promise<Tolak | { id: string }> {
    if (!atasan(p, d.salesCode)) return tolak(403, "FORBIDDEN", "Hanya SPV, SM, atau Admin tim ini yang dapat memberi tindakan.");
    if (d.jenis !== "tugas" && d.jenis !== "pendampingan") return tolak(400, "JENIS_TIDAK_VALID", "Pilih tugas atau pendampingan.");
    const isi = d.isi.trim(), judul = d.judul.trim();
    if (isi.length < TEKS_MIN || isi.length > TEKS_MAKS) return tolak(400, "ISI_TIDAK_VALID", `Tulis yang harus dikerjakan (${TEKS_MIN} sampai ${TEKS_MAKS} huruf).`);
    if (!tanggalSah(d.tenggat) || !tanggalSah(d.tinjauMulai)) return tolak(400, "TANGGAL_TIDAK_VALID", "Isi batas waktu dan tanggal tinjauan.");
    if (d.tenggat < hariIni || d.tenggat > tambahHari(hariIni, TENGGAT_MAKS)) return tolak(400, "TENGGAT_TIDAK_VALID", "Batas waktu mulai hari ini sampai 3 bulan ke depan.");
    if (d.tinjauMulai < d.tenggat || d.tinjauMulai > tambahHari(d.tenggat, TENGGAT_MAKS)) return tolak(400, "TINJAUAN_TIDAK_VALID", "Tanggal tinjauan tidak boleh sebelum batas waktu.");
    const [s] = (await db.execute(sql`SELECT sp.sales_name AS nama, sp.user_id AS "userId", coalesce(b.name, sp.principle, '') AS principle, sp.spv_name AS spv FROM sales_profile sp LEFT JOIN accurate_employee e ON e.number = sp.sales_code LEFT JOIN branch b ON b.id = e.branch_id WHERE sp.sales_code = ${d.salesCode} LIMIT 1`))
        .rows as { nama: string; userId: string | null; principle: string; spv: string | null }[];
    if (!s) return tolak(404, "TIDAK_ADA", "Sales ini tidak ditemukan.");
    const [pic] = d.pic === "saya" ? [{ id: p.id, nama: stripRoleSuffix(p.nama) }] : d.pic === "sales" ? (s.userId ? [{ id: s.userId, nama: s.nama }] : [])
        : d.pic === "spv" && s.spv ? ((await db.execute(sql`SELECT id, name AS nama FROM "user" WHERE role = 'spv' AND NOT coalesce(banned, false)`)).rows as { id: string; nama: string }[]).filter((u) => stripRoleSuffix(u.nama) === s.spv).map((u) => ({ id: u.id, nama: s.spv! })) : [];
    if (!pic) return tolak(409, "PIC_TIDAK_ADA", "Penanggung jawab itu belum punya akun aktif. Pilih yang lain.");
    const kini = await potret(d.salesCode, d.temuan, hariIni), temuan = d.temuan ? periksaBukti(kini?.bukti ?? { ...KOSONG }).find((t) => t.kode === d.temuan) : undefined;
    // Temuan dibaca ulang di server: teks buktinya tidak diambil dari layar.
    if (d.temuan && !temuan) return tolak(409, "TEMUAN_BERUBAH", "Temuan ini sudah tidak muncul di data terbaru. Muat ulang rinciannya.");
    if (!temuan && (judul.length < TEKS_MIN || judul.length > 120)) return tolak(400, "JUDUL_TIDAK_VALID", "Tulis judul singkat (5 sampai 120 huruf).");
    const id = randomUUID(), r = await db.execute(sql`INSERT INTO tindakan_sales (id, sales_code, sales_name, principle, jenis, temuan, judul, bukti, isi, pic_id, pic_nama, tenggat, tinjau_mulai, angka_awal, dibuat_oleh, dibuat_nama)
        VALUES (${id}, ${d.salesCode}, ${s.nama}, ${s.principle}, ${d.jenis}, ${temuan?.kode ?? ""}, ${temuan?.judul ?? judul}, ${temuan?.isi ?? ""}, ${isi}, ${pic.id}, ${pic.nama}, ${d.tenggat}::date, ${d.tinjauMulai}::date, ${kini ? JSON.stringify(kini.angka) : null}::jsonb, ${p.id}, ${stripRoleSuffix(p.nama)})
        ON CONFLICT (sales_code, principle, temuan) WHERE temuan <> '' AND status IN ('terbuka', 'dikerjakan') DO NOTHING RETURNING id`);
    return r.rows.length ? { id } : tolak(409, "SUDAH_ADA", "Temuan ini sudah punya tindakan yang berjalan.");
}
const KOSONG = { konsentrasi: null, tokoRepeat: 0, tokoAktif: 0, tokoTurun: 0, tokoLewatTempo: 0, tokoJks: 0, tokoJksBelumBeli: 0, alasanTeratas: null, retur: null, nilaiFaktur: null, value: 0, rataTim: null, fakturTanpaRincian: 0,
    kunjungan: { terjadwal: 0, terlaksana: 0, luarJadwal: 0, cekOutlet: 0, menghasilkanOrder: 0, ditemukan: 0, difakturkan: 0, tanpaKunjungan: 0, digantikan: { terjadwal: 0, terlaksana: 0 }, perkiraan: false } };

const ambil = async (id: string) => ((await db.execute(sql`SELECT ${KOLOM} FROM tindakan_sales t WHERE t.id = ${id}`)).rows as BarisTindakan[])[0];
/** Angka temuan sekarang, dibaca saat atasan membuka tinjauan. */
export async function potretTindakan(id: string, p: Pelaku, hariIni: string): Promise<Tolak | { angka: Potret | null; banding: Banding }> {
    const t = await ambil(id);
    if (!t || !atasan(p, t.salesCode)) return tolak(404, "TIDAK_ADA", "Tindakan ini tidak ditemukan di tim Anda.");
    const angka = (await potret(t.salesCode, t.temuan, hariIni))?.angka ?? null;
    return { angka, banding: bandingUkuran(t.angkaAwal, angka) };
}

export type IsiAksi = { aksi: AksiTindakan; catatan: string; tenggat: string; tinjauMulai: string };
export async function ubahTindakan(id: string, d: IsiAksi, p: Pelaku, hariIni: string): Promise<Tolak | { id: string; salesCode: string; status: StatusTindakan }> {
    const t = await ambil(id), catatan = d.catatan.trim();
    // Yang tidak boleh dilihat dijawab sama dengan yang tidak ada.
    if (!t || !(atasan(p, t.salesCode) || t.picId === p.id)) return tolak(404, "TIDAK_ADA", "Tindakan ini tidak ditemukan.");
    const galat = periksaTindakan(t, d.aksi, { id: p.id, atasan: atasan(p, t.salesCode) });
    if (galat) return { galat };
    if ((d.aksi !== "berhasil" && catatan.length < TEKS_MIN) || catatan.length > TEKS_MAKS) return tolak(400, "CATATAN_TIDAK_VALID", d.aksi === "lapor" ? "Tulis hasilnya (minimal 5 huruf)." : "Tulis alasannya (minimal 5 huruf).");
    if (d.aksi === "lanjutkan" && (!tanggalSah(d.tenggat) || !tanggalSah(d.tinjauMulai) || d.tenggat < hariIni || d.tenggat > tambahHari(hariIni, TENGGAT_MAKS) || d.tinjauMulai < d.tenggat || d.tinjauMulai > tambahHari(d.tenggat, TENGGAT_MAKS)))
        return tolak(400, "TENGGAT_TIDAK_VALID", "Isi batas waktu baru mulai hari ini, dan tanggal tinjauan sesudahnya.");
    const nama = stripRoleSuffix(p.nama), jadi: StatusTindakan = d.aksi === "lapor" ? "dikerjakan" : d.aksi === "lanjutkan" ? "terbuka" : d.aksi === "batalkan" ? "dibatalkan" : "selesai";
    const angka = d.aksi === "berhasil" || d.aksi === "belum_berhasil" ? (await potret(t.salesCode, t.temuan, hariIni))?.angka ?? null : null;
    const lama: RiwayatPutaran = { putaran: t.putaran, tenggat: t.tenggat, hasil: t.hasil ?? "", catatan, oleh: nama, pada: hariIni };
    const ubah = d.aksi === "lapor" ? sql`hasil = ${catatan}, hasil_nama = ${nama}, hasil_pada = now()`
        : d.aksi === "lanjutkan" ? sql`putaran = putaran + 1, riwayat = riwayat || ${JSON.stringify([lama])}::jsonb, hasil = NULL, hasil_nama = NULL, hasil_pada = NULL, tenggat = ${d.tenggat}::date, tinjau_mulai = ${d.tinjauMulai}::date`
        : sql`putusan = ${jadi === "selesai" ? d.aksi : null}, catatan_tinjau = ${catatan || null}, angka_akhir = ${angka ? JSON.stringify(angka) : null}::jsonb, ditinjau_nama = ${nama}, ditinjau_pada = now()`;
    // Status dan putaran ikut di WHERE: dua orang yang memutus bersamaan, hanya yang pertama yang tersimpan.
    const r = await db.execute(sql`UPDATE tindakan_sales SET status = ${jadi}, ${ubah} WHERE id = ${id} AND status = ${t.status} AND putaran = ${t.putaran} RETURNING id`);
    return r.rows.length ? { id, salesCode: t.salesCode, status: jadi } : tolak(409, "STATUS_BERUBAH", "Tindakan ini baru saja diubah orang lain. Muat ulang daftar.");
}
