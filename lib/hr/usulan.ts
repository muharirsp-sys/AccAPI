/*
 * Tujuan: Memutuskan usulan yang baru berlaku sesudah disahkan: susunan penilaian, uraian jabatan, dan materi pelatihan. Mengesahkan usulan sendiri boleh asal beralasan.
 * Caller: lib/kinerja/db, lib/rekrutmen/db, lib/pelatihan/db. Uji: lewat uji basis ketiganya. Dependensi: ./dasar, lib/gudang/aturan. Main Functions: periksaPutusan, isiPutusan, terakhirDitolak, timHr. Side Effects: timHr hanya SELECT.
 */
import { sql } from "drizzle-orm";
import { teks } from "@/lib/gudang/aturan";
import { baris, berlakuPada, tolak, type Isian, type Tolak } from "./dasar";
import type { Tx } from "@/lib/gudang/cermin";
import { db } from "@/lib/db";

export type Putus = "sah" | "tolak" | "batal";
type Oleh = { id: string; nama: string };
/** null = boleh. Menarik usulan adalah hak petugas yang menyusun; mengesahkan dan menolak hak yang berwenang. */
export function periksaPutusan(u: { status: string; olehId: string }, putus: Putus, a: Oleh & { kelola: boolean; sahkan: boolean }, alasan: string): Tolak | null {
    if (u.status !== "usul" && u.status !== "draf") return tolak(409, "Usulan ini sudah diputuskan. Muat ulang layar.");
    if (putus === "batal") return a.kelola ? null : tolak(403, "Akun Anda belum diberi izin menarik usulan ini.");
    if (!a.sahkan) return tolak(403, "Akun Anda belum diberi izin mengesahkan.");
    if (putus === "tolak") return alasan ? null : tolak(400, "Tulis alasan menolaknya.");
    return u.olehId === a.id && !alasan ? tolak(400, "Anda yang menyusunnya, jadi tulis alasan mengesahkannya sendiri.") : null;
}
export const bacaPutusan = (v: Isian): { putus: Putus; alasan: string } | null => { const p = teks(v.putusan, 10); return p === "sah" || p === "tolak" || p === "batal" ? { putus: p, alasan: teks(v.alasan, 300) } : null; };
export const isiPutusan = (a: Oleh, alasan: string) => ({ putusId: a.id, putusNama: a.nama, putusPada: new Date(), putusAlasan: alasan });

/** Usulan terakhirnya bila ditolak dan belum ada usulan sesudahnya, supaya penyusunnya membaca alasannya. `milik` harus memuat yang ditarik juga. */
export const terakhirDitolak = <T extends { urut: number; status: string }, R>(milik: readonly T[], ringkas: (t: T) => R): R | null => { const x = [...milik].sort((p, q) => q.urut - p.urut)[0]; return x?.status === "tolak" ? ringkas(x) : null; };

/** Yang atasan utamanya orang itu pada tanggal tersebut dan masih bekerja. */
export const timHr = async (atasanId: string, t: string, x: Pick<Tx, "execute"> = db): Promise<string[]> => (await baris<{ id: string }>(sql`SELECT DISTINCT t.karyawan_id AS id FROM hr.tugas t JOIN hr.karyawan k ON k.id = t.karyawan_id WHERE t.atasan_id = ${atasanId}::uuid AND t.jenis = 'utama' AND k.digabung_ke IS NULL AND ${berlakuPada(t)}`, x)).map((r) => r.id);
