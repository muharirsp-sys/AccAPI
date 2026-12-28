/*
 * Tujuan: Isi layar Dokumen (owner Q521, Q541, Q542, Q734-Q742): daftar satu baris tiap dokumen, rincian beserta semua versinya, jumlah untuk Beranda, dan dokumen yang diurus karyawan di Halaman Saya. Dokumen rahasia tidak pernah ikut terkirim ke yang tidak berhak, juga judulnya.
 * Caller: app/api/{dokumen,saya}, lib/pemasok (dokumen satu pemasok). Uji: ../pemasok/pemasok-pg.test.ts. Dependensi: ./aturan, ./db (AktorDokumen), lib/umum/lihat (jejakUmum). Main Functions: isiDokumen, rinciDokumen, jumlahDokumen, pilihanDokumen, dokumenSaya, dokumenHabis, bolehBerkasDokumen.
 * Side Effects: hanya SELECT.
 */
import { sql, type SQL } from "drizzle-orm";
import { baris, masihBekerja } from "@/lib/hr/dasar";
import { jejakUmum } from "@/lib/umum/lihat";
import { TAHAP_INGAT, type JenisDokumen, type Ringkas, type StatusDokumen } from "./aturan";
import type { AktorDokumen } from "./db";
import type { TandaPdf } from "./sertifikat";

const iso = (k: SQL) => sql`to_char(${k}, 'YYYY-MM-DD')`, jam = (k: SQL) => sql`to_char(${k} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
/** Kembaran bolehBuka (./aturan) di SQL, untuk tabel `d`. */
export const terbuka = (a: AktorDokumen) => sql`(d.oleh_id = ${a.id} OR d.pic_id = ${a.karyawanId}::uuid OR (CASE WHEN d.rahasia THEN ${a.hak.rahasia}::boolean ELSE ${Object.values(a.hak).some(Boolean)}::boolean END))`;
export type BarisDokumen = {
    id: string; rangkai: string; versi: number; nomor: string; jenis: JenisDokumen; judul: string; nomorAsli: string; dari: string; untuk: string; tanggal: string; mulai: string | null; sampai: string | null; tanpaBatas: boolean; bagian: string; picId: string | null; pic: string | null; rahasia: boolean; nilai: number | null; ringkas: Ringkas; evaluasi: string | null; ket: string;
    pemasokId: string | null; pemasok: string | null; asetId: string | null; aset: string | null; simpanDi: string; pinjam: string | null; pinjamPada: string | null; pinjamKet: string; berkasId: string | null; berkas: string | null; berkasTipe: string | null; tanda: TandaPdf | null; status: StatusDokumen; statusKet: string; olehId: string; oleh: string; pada: string; putus: string | null; putusPada: string | null; diubah: string;
};
const KOLOM = sql`d.id, d.rangkai, d.versi, d.nomor, d.jenis, d.judul, d.nomor_asli AS "nomorAsli", d.dari, d.untuk, ${iso(sql`d.tanggal`)} AS tanggal, ${iso(sql`d.mulai`)} AS mulai, ${iso(sql`d.sampai`)} AS sampai, d.tanpa_batas AS "tanpaBatas", d.bagian, d.pic_id AS "picId", k.nama AS pic, d.rahasia, d.nilai::float8 AS nilai, d.ringkas, ${iso(sql`d.evaluasi`)} AS evaluasi, d.ket,
    d.pemasok_id AS "pemasokId", p.nama AS pemasok, d.aset_id AS "asetId", s.kode || ' ' || s.nama AS aset, d.simpan_di AS "simpanDi", j.nama AS pinjam, ${jam(sql`d.pinjam_pada`)} AS "pinjamPada", d.pinjam_ket AS "pinjamKet", d.berkas_id AS "berkasId", b.nama AS berkas, b.tipe AS "berkasTipe", b.tanda, d.status, d.status_ket AS "statusKet", d.oleh_id AS "olehId", d.oleh_nama AS oleh, ${jam(sql`d.pada`)} AS pada, d.putus_nama AS putus, ${jam(sql`d.putus_pada`)} AS "putusPada", ${jam(sql`d.diubah_pada`)} AS diubah`;
const DARI = sql`dokumen d LEFT JOIN hr.karyawan k ON k.id = d.pic_id LEFT JOIN hr.karyawan j ON j.id = d.pinjam_id LEFT JOIN pemasok p ON p.id = d.pemasok_id LEFT JOIN umum_aset s ON s.id = d.aset_id LEFT JOIN dokumen_berkas b ON b.id = d.berkas_id`;
/** Yang berlaku mewakili dokumennya; tanpa itu yang menunggu diperiksa, lalu versi terakhirnya. `tungguId` = versi baru yang menunggu diperiksa. */
export const isiDokumen = (a: AktorDokumen, hanya: SQL = sql`true`) => baris<BarisDokumen & { tungguId: string | null }>(sql`SELECT x.*, (SELECT d.id FROM dokumen d WHERE d.rangkai = x.rangkai AND d.status = 'diterima' AND d.id <> x.id AND ${terbuka(a)}) AS "tungguId"
    FROM (SELECT DISTINCT ON (d.rangkai) ${KOLOM} FROM ${DARI} WHERE ${terbuka(a)} AND ${hanya} ORDER BY d.rangkai, d.status = 'berlaku' DESC, d.status = 'diterima' DESC, d.versi DESC) x ORDER BY x.status = 'diterima' DESC, x.status = 'berlaku' DESC, x.sampai NULLS LAST, x.pada DESC LIMIT 3000`);
export async function rinciDokumen(id: string, a: AktorDokumen) {
    const versi = await baris<BarisDokumen>(sql`SELECT ${KOLOM} FROM ${DARI} WHERE d.rangkai = (SELECT rangkai FROM dokumen WHERE id = ${id}::uuid) AND ${terbuka(a)} ORDER BY d.versi DESC`), d = versi.find((x) => x.id === id);
    if (!d) return null;
    // Catatan tentang versi rahasia tidak ikut dikirim ke yang tidak boleh membukanya.
    return { d, versi, jejak: await jejakUmum(d.rangkai, 100, sql`NOT EXISTS (SELECT 1 FROM dokumen d WHERE d.id::text = j.isi ->> 'versi' AND (${terbuka(a)}) IS NOT TRUE)`) };
}
const habis = (hariIni: string) => sql`(d.status = 'berlaku' AND (d.sampai <= ${hariIni}::date + ${TAHAP_INGAT[0]}::int OR d.evaluasi <= ${hariIni}::date) AND NOT EXISTS (SELECT 1 FROM dokumen t WHERE t.rangkai = d.rangkai AND t.status = 'diterima'))`;
/** Yang menunggu disahkan akun ini, dan yang masa berlakunya tinggal 60 hari atau sudah lewat tanpa versi baru yang menunggu. */
export async function jumlahDokumen(a: AktorDokumen, hariIni: string) {
    const [r] = await baris<{ tunggu: number; habis: number }>(sql`SELECT count(*) FILTER (WHERE d.status = 'diterima' AND ${a.hak.sahkan}::boolean)::int AS tunggu,
        count(*) FILTER (WHERE (${a.hak.kelola}::boolean OR d.pic_id = ${a.karyawanId}::uuid) AND ${habis(hariIni)})::int AS habis FROM dokumen d WHERE ${terbuka(a)}`);
    return { ...r, jumlah: r.tunggu + r.habis };
}
export async function pilihanDokumen(hariIni: string) {
    const [karyawan, bagian, pemasok, aset, simpan] = await Promise.all([
        baris<{ id: string; nama: string; akun: boolean }>(sql`SELECT k.id, k.nama, k.user_id IS NOT NULL AS akun FROM hr.karyawan k WHERE k.digabung_ke IS NULL AND ${masihBekerja(sql`k.id`, hariIni)} ORDER BY k.nama`), baris<{ n: string }>(sql`SELECT nama AS n FROM hr.bagian WHERE aktif UNION SELECT bagian FROM dokumen WHERE bagian <> '' AND NOT rahasia ORDER BY 1`),
        baris<{ id: string; nama: string }>(sql`SELECT id, nama FROM pemasok WHERE gabung_ke IS NULL AND status <> 'mati' ORDER BY upper(nama)`), baris<{ id: string; nama: string }>(sql`SELECT id, kode || ' ' || nama AS nama FROM umum_aset WHERE kondisi NOT IN ('hilang', 'dilepas') ORDER BY kode`), baris<{ n: string }>(sql`SELECT DISTINCT simpan_di AS n FROM dokumen WHERE simpan_di <> '' AND NOT rahasia ORDER BY 1`),
    ]);
    return { karyawan, bagian: bagian.map((b) => b.n), pemasok, aset, simpan: simpan.map((x) => x.n) };
}
/** Dokumen yang berlaku dan menjadi tanggung jawab karyawan ini. */
export const dokumenSaya = (karyawanId: string | null) => baris<{ id: string; nomor: string; judul: string; jenis: JenisDokumen; sampai: string | null; tanpaBatas: boolean; evaluasi: string | null; berkasId: string | null; tunggu: boolean }>(sql`SELECT d.id, d.nomor, d.judul, d.jenis, ${iso(sql`d.sampai`)} AS sampai, d.tanpa_batas AS "tanpaBatas", ${iso(sql`d.evaluasi`)} AS evaluasi, d.berkas_id AS "berkasId", EXISTS (SELECT 1 FROM dokumen t WHERE t.rangkai = d.rangkai AND t.status = 'diterima') AS tunggu FROM dokumen d WHERE d.pic_id = ${karyawanId}::uuid AND d.status = 'berlaku' ORDER BY d.sampai NULLS LAST, d.nomor`);
/** Dokumen tanggung jawabnya yang perlu diurus: tinggal 60 hari, sudah lewat, atau tiba waktunya ditinjau, dan belum ada versi barunya. */
export const dokumenHabis = async (karyawanId: string | null, hariIni: string): Promise<number> => (await baris<{ n: number }>(sql`SELECT count(*)::int AS n FROM dokumen d WHERE d.pic_id = ${karyawanId}::uuid AND ${habis(hariIni)}`))[0].n;
/** Berkas dokumen mengikuti dokumennya; bukti pemasok hanya untuk yang mengurus atau mengesahkan pemasok. */
export async function bolehBerkasDokumen(id: string, a: AktorDokumen, pemasok: boolean): Promise<boolean> {
    const [r] = await baris<{ ya: boolean }>(sql`SELECT (EXISTS (SELECT 1 FROM dokumen d WHERE d.berkas_id = ${id}::uuid AND ${terbuka(a)}) OR (${pemasok}::boolean AND EXISTS (SELECT 1 FROM pemasok_usul u WHERE u.berkas_id = ${id}::uuid))) AS ya`);
    return r.ya;
}
