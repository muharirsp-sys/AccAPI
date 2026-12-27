/*
 * Tujuan: Membandingkan hitungan sistem dengan hitungan perusahaan yang diunggah (owner Q372). Caller: ./periode, ./lihat. Dependensi: ./aturan bandingkan. Main Functions: muatBanding, ringkasBanding. Side Effects: hanya SELECT.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import type { Tx } from "@/lib/gudang/cermin";
import { bandingkan, type Baris } from "./aturan";
import { baris } from "./dasar";

export type Beda = ReturnType<typeof bandingkan>;
type Baca = { karyawanId: string; nama: string; nomor: string; baris: Baris[] | null; bersih: number | null; isi: Record<string, number> | null; total: number | null; berkas: string | null };
/** Yang hanya ada di salah satu sisi ikut disebut; `beda` null = tidak ada pembandingnya. */
export async function muatBanding(periodeId: string, x: Pick<Tx, "execute"> = db): Promise<{ karyawanId: string; nama: string; nomor: string; sistem: number | null; perusahaan: number | null; beda: Beda | null }[]> {
    const rows = await baris<Baca>(sql`SELECT k.id AS "karyawanId", k.nama, k.nomor, o.baris, o.bersih::float8 AS bersih, b.isi, b.total::float8 AS total, b.berkas FROM (SELECT * FROM hr.gaji_orang WHERE periode_id = ${periodeId}::uuid AND baris <> '[]'::jsonb) o FULL JOIN (SELECT * FROM hr.gaji_banding WHERE periode_id = ${periodeId}::uuid) b ON b.karyawan_id = o.karyawan_id JOIN hr.karyawan k ON k.id = coalesce(o.karyawan_id, b.karyawan_id) ORDER BY k.nama`, x);
    return rows.map((r) => ({ karyawanId: r.karyawanId, nama: r.nama, nomor: r.nomor, sistem: r.bersih, perusahaan: r.total, beda: r.isi && r.total !== null ? bandingkan(r.baris ?? [], r.bersih ?? 0, { isi: r.isi, total: r.total }) : null }));
}
export async function ringkasBanding(periodeId: string, x: Pick<Tx, "execute"> = db) {
    const rows = await muatBanding(periodeId, x), dibanding = rows.filter((r) => r.beda);
    return { dibanding: dibanding.length, selisih: dibanding.filter((r) => r.beda!.length).length, tanpa: rows.length - dibanding.length };
}
