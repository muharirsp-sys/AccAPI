/*
 * Tujuan: Yang dipakai bersama semua bagian HRD: akun dan izinnya, kunci tulis, catatan kejadian tiap orang (hr.jejak), dan mencari karyawan dari akunnya.
 * Caller: lib/hr/*, app/api/{karyawan,saya}. Dependensi: ./aturan, lib/gudang/db (tolak, baris, isiSama, SUDAH_ADA). Main Functions: akunHr, masukHr, kunci, catat, karyawanAkun, aktifPada. Side Effects: catat menulis hr.jejak; kunci mengambil advisory lock sampai transaksi selesai.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { hrJejak, hrKaryawan } from "@/db/schema";
import { db } from "@/lib/db";
import type { Tx } from "@/lib/gudang/cermin";
import { tolak } from "@/lib/gudang/db";
import type { resolveRequestPermissions } from "@/lib/rbac/resolve";
import { tanggalWita } from "@/lib/tampil";
import { IZIN_HR, IZIN_HR_SEMUA } from "./aturan";

export { SUDAH_ADA, baris, isiSama, jalankan, tolak, type Tolak } from "@/lib/gudang/db";
export type Isian = Record<string, unknown>;
/** `kelola` = petugas HRD. `lihat` ikut terbuka bagi yang mengelola, mencatat kehadiran, atau mengatur; data pribadi dan pengaduan tidak pernah ikut terbuka. */
/** Akun yang masih bisa masuk; dipakai dengan `"user" u`. */
export const AKTIF = sql`NOT (coalesce(u.banned, false) AND (u."banExpires" IS NULL OR u."banExpires" > now()))`;
export type Aktor = { id: string; nama: string; lihat: boolean; kelola: boolean; pribadi: boolean; hadir: boolean; aduan: boolean; atur: boolean };
type Sesi = { user: { id: string; name?: string | null } };
export function akunHr(session: Sesi, izin: ReadonlySet<string>): Aktor {
    const punya = (k: keyof typeof IZIN_HR) => izin.has(IZIN_HR[k]);
    return { id: session.user.id, nama: session.user.name ?? session.user.id, lihat: punya("lihat") || punya("kelola") || punya("hadir") || punya("atur"), kelola: punya("kelola"), pribadi: punya("pribadi"), hadir: punya("hadir"), aduan: punya("aduan"), atur: punya("atur") };
}
type Gate = Awaited<ReturnType<typeof resolveRequestPermissions>>;
/** Untuk layar Karyawan. Halaman Saya memakai akunHr langsung karena terbuka bagi setiap karyawan. */
export function masukHr(gate: Gate): { response: Response; a?: undefined } | { response?: undefined; a: Aktor } {
    if (gate.response) return { response: gate.response };
    return IZIN_HR_SEMUA.some((k) => gate.perms.has(k)) ? { a: akunHr(gate.session, gate.perms) } : { response: NextResponse.json({ error: "Akun Anda belum diberi izin Karyawan. Hubungi Admin." }, { status: 403 }) };
}

export const BERUBAH = tolak(409, "Data ini baru saja berubah. Muat ulang layar, lalu periksa lagi."), ASING = tolak(400, "Isian ini tidak dikenal. Muat ulang layar."), TIADA = tolak(404, "Catatan itu tidak ditemukan.");
export const kunci = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('hr'))`);
/** `pribadi` = isinya hanya untuk pemegang izin data pribadi. */
export const catat = (tx: Tx, karyawanId: string | null, jenis: string, keterangan: string, a: { id: string; nama: string }, x: { isi?: unknown; pribadi?: boolean } = {}) =>
    tx.insert(hrJejak).values({ id: crypto.randomUUID(), karyawanId, jenis, keterangan, pribadi: x.pribadi ?? false, isi: x.isi ?? null, olehId: a.id, olehNama: a.nama, pada: new Date() });

export type Karyawan = typeof hrKaryawan.$inferSelect;
export const karyawanAkun = async (userId: string, x: Pick<Tx, "select"> = db): Promise<Karyawan | null> => (await x.select().from(hrKaryawan).where(and(eq(hrKaryawan.userId, userId), isNull(hrKaryawan.digabungKe))))[0] ?? null;
export const muatKaryawan = async (id: string, x: Pick<Tx, "select"> = db): Promise<Karyawan | null> => (id ? (await x.select().from(hrKaryawan).where(and(eq(hrKaryawan.id, id), isNull(hrKaryawan.digabungKe))))[0] : null) ?? null;
/** Penugasan atau masa kerja (alias tabel `t`) yang berlaku pada tanggal itu. */
/** `sejak` = cukup berlaku pada sebagian rentang sejak..t. */
export const berlakuPada = (t: string, sejak = t) => sql`(t.batal_alasan = '' AND t.mulai <= ${t}::date AND (t.selesai IS NULL OR t.selesai >= ${sejak}::date))`;
/** Belum punya masa kerja = belum diisi HRD, jadi dianggap masih bekerja; yang masa kerjanya sudah ditutup semua = keluar. */
export const masihBekerja = (kid: ReturnType<typeof sql>, t: string, sejak = t) => sql`(NOT EXISTS (SELECT 1 FROM hr.masa_kerja t WHERE t.karyawan_id = ${kid} AND t.batal_alasan = '') OR EXISTS (SELECT 1 FROM hr.masa_kerja t WHERE t.karyawan_id = ${kid} AND ${berlakuPada(t, sejak)}))`;
/** null = bekerja pada tanggal itu. `mulai` = tanggal masuknya masih akan datang; tanpa itu masa kerjanya sudah berakhir. */
export async function luarMasa(karyawanId: string, t: string, x: Pick<Tx, "execute"> = db): Promise<{ mulai: string | null } | null> {
    const [r] = (await x.execute(sql`SELECT ${masihBekerja(sql`${karyawanId}::uuid`, t)} AS ya, (SELECT to_char(min(m.mulai), 'YYYY-MM-DD') FROM hr.masa_kerja m WHERE m.karyawan_id = ${karyawanId}::uuid AND m.batal_alasan = '' AND m.mulai > ${t}::date) AS mulai`)).rows as { ya: boolean; mulai: string | null }[];
    return r.ya ? null : { mulai: r.mulai };
}
export const tolakMasa = (m: { mulai: string | null }) => tolak(409, m.mulai ? `Masa kerjanya baru mulai ${tanggalWita(m.mulai)}.` : "Masa kerjanya sudah berakhir. Hubungi HRD.");
/** Atasan personalia pada tanggal itu, hanya bila ia masih bekerja dan punya akun untuk memutuskannya. */
export async function atasanPada(tx: Pick<Tx, "execute">, karyawanId: string, t: string): Promise<{ id: string; nama: string; userId: string } | null> {
    const r = (await tx.execute(sql`SELECT k.id, k.nama, k.user_id AS "userId" FROM hr.tugas t JOIN hr.karyawan k ON k.id = t.atasan_id WHERE t.karyawan_id = ${karyawanId}::uuid AND t.jenis = 'utama' AND ${berlakuPada(t)} AND k.user_id IS NOT NULL AND k.digabung_ke IS NULL AND ${masihBekerja(sql`k.id`, t)} ORDER BY t.mulai DESC LIMIT 1`)).rows as { id: string; nama: string; userId: string }[];
    return r[0] ?? null;
}
