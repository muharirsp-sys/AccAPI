/*
 * Tujuan: Yang dipakai bersama semua bagian Gaji: akun dan izinnya, kunci tulis, periode, serta catatan kejadian (hr.gaji_jejak) termasuk siapa yang membuka dan mengunduh (owner Q383).
 * Caller: lib/gaji/*, app/api/gaji/**. Dependensi: ./aturan, lib/hr/dasar. Main Functions: akunGaji, masukGaji, kunciGaji, catatGaji, muatPeriode, namaBulan. Side Effects: catatGaji menulis hr.gaji_jejak; kunciGaji mengambil advisory lock sampai transaksi selesai.
 */
import { eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { hrGajiJejak, hrGajiPeriode } from "@/db/schema";
import { db } from "@/lib/db";
import type { Tx } from "@/lib/gudang/cermin";
import { tolak } from "@/lib/hr/dasar";
import type { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { IZIN_GAJI, IZIN_GAJI_SEMUA } from "./aturan";

export { ASING, BERUBAH, SUDAH_ADA, TIADA, baris, isiSama, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
/** `lihat` ikut terbuka bagi yang menyusun, memeriksa, mengesahkan, atau membayar. Mengunduh perlu izinnya sendiri. */
export type AktorGaji = { id: string; nama: string } & Record<keyof typeof IZIN_GAJI, boolean>;
type Sesi = { user: { id: string; name?: string | null } };
export function akunGaji(session: Sesi, izin: ReadonlySet<string>): AktorGaji {
    const p = (k: keyof typeof IZIN_GAJI) => izin.has(IZIN_GAJI[k]);
    return { id: session.user.id, nama: session.user.name ?? session.user.id, lihat: p("lihat") || p("kelola") || p("periksa") || p("sahkan") || p("bayar"), kelola: p("kelola"), periksa: p("periksa"), sahkan: p("sahkan"), unduh: p("unduh"), bayar: p("bayar") };
}
export function masukGaji(gate: Awaited<ReturnType<typeof resolveRequestPermissions>>): { response: Response; a?: undefined } | { response?: undefined; a: AktorGaji } {
    if (gate.response) return { response: gate.response };
    return IZIN_GAJI_SEMUA.some((k) => gate.perms.has(k)) ? { a: akunGaji(gate.session, gate.perms) } : { response: NextResponse.json({ error: "Akun Anda belum diberi izin Gaji. Hubungi Admin." }, { status: 403 }) };
}
export const SENDIRI = tolak(403, "Ini menyangkut penghasilan Anda sendiri, jadi harus dikerjakan orang lain.");
/** Terpisah dari kunci data karyawan, supaya absen tidak menunggu hitungan gaji selesai. */
export const kunciGaji = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('hr_gaji'))`);
export const catatGaji = (x: Pick<Tx, "insert">, a: { id: string; nama: string }, jenis: string, keterangan: string, r: { periodeId?: string | null; karyawanId?: string | null; isi?: unknown } = {}) =>
    x.insert(hrGajiJejak).values({ periodeId: r.periodeId ?? null, karyawanId: r.karyawanId ?? null, jenis, keterangan, isi: r.isi ?? null, olehId: a.id, olehNama: a.nama, pada: new Date() });
export type Periode = typeof hrGajiPeriode.$inferSelect;
export const muatPeriode = async (id: string, x: Pick<Tx, "select"> = db): Promise<Periode | null> => (id ? (await x.select().from(hrGajiPeriode).where(eq(hrGajiPeriode.id, id)))[0] : null) ?? null;
export { namaBulan } from "./aturan";
export const kunciBulan = (tahun: number, bulan: number) => `${tahun}-${String(bulan).padStart(2, "0")}`;
