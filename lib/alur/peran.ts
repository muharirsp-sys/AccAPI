/*
 * Tujuan: Siapa yang memegang tiap langkah (owner Q817). Langkah ditujukan ke jabatan, bagian, grup, atau atasan, dan orangnya dibaca saat dibutuhkan, jadi pergantian karyawan tidak merusak alur maupun pekerjaan yang sedang berjalan.
 *   Hanya akun yang aktif. Jabatan dan bagian dibaca dari penugasan yang berlaku hari itu, termasuk penugasan pengganti; satu bagian memuat bagian di bawahnya.
 * Caller: ./{db,kerja,lihat}. Uji: ./alur-pg.test.ts. Dependensi: lib/hr/dasar. Main Functions: PERAN, peranAkun, orangKunci, kunciPetugas. Side Effects: baca saja.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import type { Tx } from "@/lib/gudang/cermin";
import { AKTIF, baris, berlakuPada, masihBekerja } from "@/lib/hr/dasar";
import { namaPetugas, type Pemulai, type Petugas } from "./aturan";

/** Awalan `WITH`: tabel `peran(id akun, nama, kunci)` untuk semua akun aktif. Satu-satunya tempat arti petugas ditentukan. */
export const PERAN = (hariIni: string) => sql`WITH RECURSIVE akun AS (
    SELECT u.id, coalesce(u.name, u.id) AS nama, k.id AS kid FROM "user" u LEFT JOIN hr.karyawan k ON k.user_id = u.id AND k.digabung_ke IS NULL AND ${masihBekerja(sql`k.id`, hariIni)} WHERE ${AKTIF}),
jab AS (SELECT DISTINCT a.id, a.nama, j.id AS jid, j.bagian_id FROM akun a JOIN hr.tugas t ON t.karyawan_id = a.kid JOIN hr.jabatan j ON j.id = t.jabatan_id WHERE ${berlakuPada(hariIni)}),
bag(id, nama, bid) AS (SELECT id, nama, bagian_id FROM jab UNION SELECT b.id, b.nama, i.induk_id FROM bag b JOIN hr.bagian i ON i.id = b.bid WHERE i.induk_id IS NOT NULL),
peran AS (
    SELECT id, nama, 'akun:' || id AS kunci FROM akun UNION SELECT id, nama, 'jabatan:' || jid FROM jab UNION SELECT id, nama, 'bagian:' || bid FROM bag
    UNION SELECT a.id, a.nama, 'grup:' || g.group_id FROM akun a JOIN user_group g ON g.user_id = a.id
    UNION SELECT a.id, a.nama, 'atasan:' || b.user_id FROM akun a JOIN hr.tugas t ON t.atasan_id = a.kid JOIN hr.karyawan b ON b.id = t.karyawan_id WHERE t.jenis = 'utama' AND ${berlakuPada(hariIni)} AND b.user_id IS NOT NULL AND b.digabung_ke IS NULL)`;

/** Semua kunci yang dipegang satu akun. */
export const peranAkun = async (akunId: string, hariIni: string, x: Pick<Tx, "execute"> = db): Promise<Set<string>> => new Set((await baris<{ kunci: string }>(sql`${PERAN(hariIni)} SELECT kunci FROM peran WHERE id = ${akunId}`, x)).map((r) => r.kunci));
export type Orang = { id: string; nama: string };
/** Orang yang memegang tiap kunci, urut nama. Kunci tanpa orang tidak ada di hasilnya. */
export async function orangKunci(kunci: readonly string[], hariIni: string, x: Pick<Tx, "execute"> = db): Promise<Map<string, Orang[]>> {
    const per = new Map<string, Orang[]>();
    if (kunci.length) for (const r of await baris<Orang & { kunci: string }>(sql`${PERAN(hariIni)} SELECT id, nama, kunci FROM peran WHERE kunci IN (${sql.join([...new Set(kunci)].map((k) => sql`${k}`), sql`, `)}) ORDER BY nama, id`, x)) per.set(r.kunci, [...(per.get(r.kunci) ?? []), { id: r.id, nama: r.nama }]);
    return per;
}
/** Penerima satu langkah pada satu pekerjaan. */
export const kunciPetugas = (p: Petugas, pemulai: Orang): { kunci: string; nama: string } => (p.jenis === "pemulai" ? { kunci: `akun:${pemulai.id}`, nama: pemulai.nama } : p.jenis === "atasan" ? { kunci: `atasan:${pemulai.id}`, nama: `Atasan ${pemulai.nama}` } : { kunci: `${p.jenis}:${p.id}`, nama: namaPetugas(p) });
export const kunciPemulai = (p: Pemulai) => (p.jenis === "semua" ? null : `${p.jenis}:${p.id}`);
