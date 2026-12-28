/*
 * Tujuan: Isi layar Usulan Perbaikan: daftar menurut izin, satu usulan beserta yang mirip dan yang digabung, jumlah untuk Beranda, dan laporan bulanan (owner Q854-Q863).
 * Caller: app/api/perbaikan, app/api/saya. Uji: ./perbaikan-pg.test.ts. Dependensi: ./{aturan,db,tahap}. Main Functions: daftarUsulan, rincianUsulan, jumlahUsulan, laporanBulan. Side Effects: baca saja.
 */
import { and, asc, desc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { kontrolAuditLog, perbaikan } from "@/db/schema";
import { db } from "@/lib/db";
import { baris } from "@/lib/gudang/db";
import { AKTIF } from "@/lib/persetujuan/db";
import { bolehLihat, hematJam, langkahPerbaikan, mirip, type AktorPerbaikan, type StatusPerbaikan } from "./aturan";
import { ukurSesudah, type Usulan } from "./db";

const P = perbaikan, L = kontrolAuditLog, MAKS = 300;
export type Bagian = "saya" | "nilai" | "jalan" | "selesai";
/** Tulisan pengusul tampil utuh; angka uang hanya untuk yang menilai dan pimpinan. */
const rapikan = (r: Usulan, a: AktorPerbaikan) => ({ ...r, hematUang: a.nilai || a.semua ? r.hematUang : null, hematDasar: a.nilai || a.semua ? r.hematDasar : "", jam: hematJam(r), diajukanPada: r.diajukanPada.toISOString(), diputusPada: r.diputusPada?.toISOString() ?? null, diterapkanPada: r.diterapkanPada?.toISOString() ?? null, dinilaiPada: r.dinilaiPada?.toISOString() ?? null });
export type BarisUsulan = ReturnType<typeof rapikan> & { gabungan: number; tujuan: { nomor: string; status: StatusPerbaikan } | null };
const muat = async (di: SQL | undefined, a: AktorPerbaikan, urut: SQL[] = [desc(P.diajukanPada)]): Promise<{ rows: BarisUsulan[]; penuh: boolean }> => {
    const semua = await db.select().from(P).where(di).orderBy(...urut).limit(MAKS + 1), rows = semua.slice(0, MAKS), anak = rows.length ? await db.select({ ke: P.gabungKe, n: sql<number>`count(*)::int` }).from(P).where(inArray(P.gabungKe, rows.map((r) => r.id))).groupBy(P.gabungKe) : [];
    const ke = rows.flatMap((r) => r.gabungKe ?? []), tujuan = new Map((ke.length ? await db.select({ id: P.id, nomor: P.nomor, status: P.status }).from(P).where(inArray(P.id, ke)) : []).map((t) => [t.id, { nomor: t.nomor, status: t.status }])), n = new Map(anak.map((x) => [x.ke, x.n]));
    return { rows: rows.map((r) => ({ ...rapikan(r, a), gabungan: n.get(r.id) ?? 0, tujuan: tujuan.get(r.gabungKe ?? "") ?? null })), penuh: semua.length > MAKS };
};
export async function daftarUsulan(a: AktorPerbaikan, bagian: Bagian): Promise<{ rows: BarisUsulan[]; penuh: boolean } | null> {
    const luas = a.nilai || a.semua;
    if (bagian === "saya") return muat(eq(P.pengusulId, a.id), a);
    if (bagian === "nilai") return luas ? muat(eq(P.status, "usul"), a, [asc(P.diajukanPada)]) : null;
    if (bagian === "jalan") return muat(and(inArray(P.status, ["jalan", "terap"]), luas ? undefined : eq(P.picId, a.id)), a, [asc(P.batas)]);
    return luas ? muat(inArray(P.status, ["selesai", "tolak"]), a, [desc(P.diputusPada)]) : muat(and(eq(P.status, "selesai"), eq(P.picId, a.id)), a, [desc(P.dinilaiPada)]);
}
const orang = () => baris<{ id: string; nama: string }>(sql`SELECT u.id, coalesce(u.name, u.id) AS nama FROM "user" u WHERE ${AKTIF} ORDER BY 2, 1 LIMIT 1000`);
export async function rincianUsulan(a: AktorPerbaikan, id: string, hariIni: string) {
    const [r] = await db.select().from(P).where(eq(P.id, id));
    if (!r || !bolehLihat(r, a)) return null;
    const langkah = langkahPerbaikan(r, a), [[baru], anak, jejak, calon, lain] = await Promise.all([muat(eq(P.id, id), a).then((x) => x.rows),
        a.nilai || a.semua || r.picId === a.id ? db.select({ id: P.id, nomor: P.nomor, judul: P.judul, masalah: P.masalah, usulan: P.usulan, pengusul: P.pengusulNama }).from(P).where(eq(P.gabungKe, id)).orderBy(asc(P.diajukanPada)) : [],
        db.select({ id: L.id, ket: L.action, oleh: L.actorName, pada: L.createdAt }).from(L).where(and(eq(L.entity, "perbaikan"), eq(L.entityId, id))).orderBy(desc(L.createdAt)).limit(100),
        langkah.some((l) => l === "putus" || l === "atur" || l === "buka") ? orang() : [], langkah.includes("putus") ? db.select().from(P).where(and(ne(P.id, id), inArray(P.status, ["usul", "jalan", "terap"]))).orderBy(desc(P.diajukanPada)).limit(500) : []]);
    const ringkas = (x: Usulan) => ({ id: x.id, nomor: x.nomor, judul: x.judul, status: x.status });
    return { r: baru, langkah: baru.gabungan ? langkah.filter((l) => l !== "tarik") : langkah, anak, calon, mirip: mirip(r, lain).map(ringkas), lain: lain.map(ringkas), sesudah: langkah.includes("nilai") ? await ukurSesudah(r, hariIni) : null, riwayat: jejak.map((j) => ({ id: j.id, ket: j.ket, oleh: j.oleh ?? "", pada: j.pada.toISOString() })) };
}
export type RincianUsulan = NonNullable<Awaited<ReturnType<typeof rincianUsulan>>>;
/** Untuk Beranda dan Halaman Saya. */
export async function jumlahUsulan(a: AktorPerbaikan): Promise<{ dinilai: number; hasil: number; kerja: number }> {
    const [x] = await db.select({ dinilai: sql<number>`count(*) FILTER (WHERE ${P.status} = 'usul')::int`, hasil: sql<number>`count(*) FILTER (WHERE ${P.status} = 'terap' AND ${P.diterapkanPada} < now() - interval '8 days')::int`, kerja: sql<number>`count(*) FILTER (WHERE ${P.status} = 'jalan' AND ${P.picId} = ${a.id})::int` }).from(P).where(or(eq(P.status, "usul"), eq(P.status, "terap"), eq(P.status, "jalan")));
    return a.nilai ? x : { ...x, dinilai: 0, hasil: 0 };
}

const KELOMPOK = { ditemukan: "Diajukan", disetujui: "Diterima", diterapkan: "Sudah diterapkan", terbukti: "Terbukti membaik", ulang: "Perlu ditinjau lagi", kurang: "Datanya belum cukup", tolak: "Tidak dilanjutkan" } as const;
export type KelompokLaporan = keyof typeof KELOMPOK;
export const NAMA_LAPORAN: Readonly<Record<KelompokLaporan, string>> = KELOMPOK;
/** Menurut tanggal kejadiannya di bulan itu (WITA). Tiap angka bisa dibuka daftarnya (Q863). */
export async function laporanBulan(a: AktorPerbaikan, bulan: string) {
    const awal = sql`((${`${bulan}-01`}::date)::timestamp AT TIME ZONE 'Asia/Makassar')`, akhir = sql`((${`${bulan}-01`}::date + interval '1 month')::timestamp AT TIME ZONE 'Asia/Makassar')`, di = (k: SQL | AnyPgColumn) => sql`(${k} >= ${awal} AND ${k} < ${akhir})`;
    const { rows, penuh } = await muat(or(di(P.diajukanPada), di(P.diputusPada), di(P.diterapkanPada), di(P.dinilaiPada)), a), wita = (t: string | null) => (t ? new Date(Date.parse(t) + 28_800_000).toISOString().slice(0, 7) === bulan : false);
    const isi: Record<KelompokLaporan, BarisUsulan[]> = { ditemukan: rows.filter((r) => wita(r.diajukanPada) && r.status !== "batal"), disetujui: rows.filter((r) => wita(r.diputusPada) && ["jalan", "terap", "selesai"].includes(r.status)), diterapkan: rows.filter((r) => wita(r.diterapkanPada)), terbukti: rows.filter((r) => wita(r.dinilaiPada) && r.hasil === "terbukti"), ulang: rows.filter((r) => wita(r.dinilaiPada) && r.hasil === "ulang"), kurang: rows.filter((r) => wita(r.dinilaiPada) && r.hasil === "kurang"), tolak: rows.filter((r) => wita(r.diputusPada) && r.status === "tolak") };
    const jumlah = (x: readonly BarisUsulan[], f: (r: BarisUsulan) => number) => Math.round(x.reduce((s, r) => s + f(r), 0) * 10) / 10;
    return { bulan, isi, penuh, jamDisetujui: jumlah(isi.disetujui, (r) => r.jam), jamTerbukti: jumlah(isi.terbukti, (r) => r.jam), uang: jumlah(isi.terbukti, (r) => r.hematUang ?? 0) };
}
export type LaporanBulan = Awaited<ReturnType<typeof laporanBulan>>;
