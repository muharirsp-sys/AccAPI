/*
 * Tujuan: Layar Pekerjaan Otomatis (owner Q834-Q843): hasil tiap pekerjaan, pemilik dan penanggung jawabnya, dan jeda beralasan.
 * Caller: app/api/otomatis, lib/beranda. Uji: lib/perbaikan/perbaikan-pg.test.ts. Dependensi: ./aturan, lib/pemulihan/jejak. Main Functions: daftarKerja, rincianKerja, jumlahPerlu, simpanPemilik, jeda, lanjutkan. Side Effects: tulis otomatis_atur, kontrol_audit_log.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { kontrolAuditLog, otomatisAtur, otomatisHari } from "@/db/schema";
import { db } from "@/lib/db";
import { tanggal, teks } from "@/lib/gudang/aturan";
import type { Tx } from "@/lib/gudang/cermin";
import { ASING, BERUBAH, baris, jalankan, tolak, type Isian, type Tolak } from "@/lib/hr/dasar";
import { geser } from "@/lib/hr/aturan";
import { tulisJejak } from "@/lib/pemulihan/jejak";
import { AKTIF } from "@/lib/persetujuan/db";
import { tanggalWita } from "@/lib/tampil";
import { ALASAN_MIN, DI_SERVER, IZIN_OTOMATIS, IZIN_OTOMATIS_SEMUA, KERJA_SAH, PERLU, batasJeda, keadaanKerja, kerja, kodeKerja, type KeadaanKerja, type KodeKerja } from "./aturan";

export type AktorOtomatis = { id: string; nama: string; atur: boolean };
const A = otomatisAtur, L = kontrolAuditLog, ENTITAS = "otomatis";
type Atur = typeof otomatisAtur.$inferSelect;
/** Pemilik dan penanggung jawab harus bisa membuka layarnya sendiri. */
const calon = (x: Pick<Tx, "execute"> = db) => baris<{ id: string; nama: string }>(sql`SELECT u.id, coalesce(u.name, u.id) AS nama FROM "user" u WHERE ${AKTIF} AND EXISTS (SELECT 1 FROM user_group g JOIN group_permission p ON p.group_id = g.group_id WHERE g.user_id = u.id AND p.permission_key IN (${sql.join(IZIN_OTOMATIS_SEMUA.map((k) => sql`${k}`), sql`, `)})) ORDER BY 2, 1`, x);
const sedangJeda = (r: Atur | undefined, hariIni: string) => (r?.jedaSejak && r.jedaSampai && r.jedaSampai >= hariIni ? { sejak: r.jedaSejak.toISOString(), sampai: r.jedaSampai, alasan: r.jedaAlasan, nama: r.jedaNama ?? "" } : null);
/** Yang memegang pekerjaan itu boleh menjedanya (Q842). */
const bolehJeda = (kode: KodeKerja, r: Atur | undefined, a: AktorOtomatis) => Boolean(kerja(kode).jeda) && (a.atur || r?.pemilikId === a.id || r?.picId === a.id);

type Catatan = { kode: string; berhasil: number; gagal: number; dijeda: number; berhasilPada: string | null; gagalPada: string | null; sebab: string; lamaMs: number; dijedaPada: string | null; mati: boolean };
/** Angka hari ini, dan kapan terakhir berhasil atau gagal dalam 60 hari. */
const catatan = async (hariIni: string) => new Map((await baris<Catatan>(sql`SELECT kode, coalesce(sum(berhasil) FILTER (WHERE tanggal = ${hariIni}::date), 0)::int AS berhasil, coalesce(sum(gagal) FILTER (WHERE tanggal = ${hariIni}::date), 0)::int AS gagal, coalesce(sum(dijeda) FILTER (WHERE tanggal = ${hariIni}::date), 0)::int AS dijeda,
        to_char(max(berhasil_pada) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "berhasilPada", to_char(max(gagal_pada) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "gagalPada", coalesce((array_agg(sebab ORDER BY gagal_pada DESC) FILTER (WHERE gagal_pada IS NOT NULL))[1], '') AS sebab,
        coalesce((array_agg(lama_ms ORDER BY tanggal DESC))[1], 0) AS "lamaMs", to_char(max(dijeda_pada) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "dijedaPada", coalesce((array_agg(mati ORDER BY dijeda_pada DESC NULLS LAST))[1], false) AS mati FROM otomatis_hari WHERE tanggal > ${geser(hariIni, -60)}::date GROUP BY kode`)).map((r) => [r.kode, r]));
export type BarisKerja = { kode: KodeKerja; keadaan: KeadaanKerja; berhasil: number; gagal: number; berhasilPada: string | null; gagalPada: string | null; sebab: string; lamaMs: number; pemilikId: string; pemilik: string; picId: string; pic: string; jeda: ReturnType<typeof sedangJeda>; bisaJeda: boolean; versi: string };
export async function daftarKerja(a: AktorOtomatis, hariIni: string, kini = new Date()): Promise<{ rows: BarisKerja[]; server: typeof DI_SERVER; atur: boolean; calon: { id: string; nama: string }[] }> {
    const [c, atur, orang, [awal]] = await Promise.all([catatan(hariIni), db.select().from(A), a.atur ? calon() : [], baris<{ sejak: string | null }>(sql`SELECT to_char(min(least(berhasil_pada, gagal_pada, dijeda_pada)) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS sejak FROM otomatis_hari`)]), per = new Map(atur.map((r) => [r.kode, r]));
    const rows = KERJA_SAH.map((kode): BarisKerja => {
        const x = c.get(kode), r = per.get(kode), jeda = sedangJeda(r, hariIni), berhasilPada = x?.berhasilPada ?? null, gagalPada = x?.gagalPada ?? null;
        return { kode, keadaan: keadaanKerja(kerja(kode), { berhasilPada, gagalPada, dijedaPada: x?.dijedaPada ?? null, mati: x?.mati ?? false, jeda: jeda !== null, sejak: awal?.sejak ?? null }, kini), berhasil: x?.berhasil ?? 0, gagal: x?.gagal ?? 0, berhasilPada, gagalPada, sebab: x?.sebab ?? "", lamaMs: x?.lamaMs ?? 0,
            pemilikId: r?.pemilikId ?? "", pemilik: r?.pemilikNama ?? "", picId: r?.picId ?? "", pic: r?.picNama ?? "", jeda, bisaJeda: bolehJeda(kode, r, a), versi: r?.diubahPada.toISOString() ?? "" };
    }), urut: KeadaanKerja[] = ["gagal", "telat", "jeda", "belum", "mati", "sehat"];
    return { rows: rows.sort((x, y) => urut.indexOf(x.keadaan) - urut.indexOf(y.keadaan)), server: DI_SERVER, atur: a.atur, calon: orang };
}
export type DaftarKerja = Awaited<ReturnType<typeof daftarKerja>>;
export async function rincianKerja(kode: KodeKerja, hariIni: string) {
    const [hari, riwayat] = await Promise.all([
        db.select({ tanggal: otomatisHari.tanggal, berhasil: otomatisHari.berhasil, gagal: otomatisHari.gagal, dijeda: otomatisHari.dijeda, sebab: otomatisHari.sebab, lamaMs: otomatisHari.lamaMs }).from(otomatisHari).where(and(eq(otomatisHari.kode, kode), sql`${otomatisHari.tanggal} > ${geser(hariIni, -14)}::date`)).orderBy(desc(otomatisHari.tanggal)),
        db.select({ id: L.id, ket: L.action, oleh: L.actorName, pada: L.createdAt }).from(L).where(and(eq(L.entity, ENTITAS), eq(L.entityId, kode))).orderBy(desc(L.createdAt)).limit(30)]);
    return { hari, riwayat: riwayat.map((r) => ({ id: r.id, ket: r.ket, oleh: r.oleh ?? "", pada: r.pada.toISOString() })) };
}
export type RincianKerja = Awaited<ReturnType<typeof rincianKerja>>;
/** Untuk Beranda: yang gagal atau terlambat. */
export async function jumlahPerlu(a: AktorOtomatis, hariIni: string): Promise<{ jumlah: number; gagal: number; tanpaPemilik: number }> {
    const { rows } = await daftarKerja({ ...a, atur: false }, hariIni), perlu = rows.filter((r) => PERLU.includes(r.keadaan));
    return { jumlah: perlu.length, gagal: perlu.filter((r) => r.keadaan === "gagal").length, tanpaPemilik: rows.filter((r) => !r.pemilikId || !r.picId).length };
}

async function ambil(tx: Tx, v: Isian): Promise<{ kode: KodeKerja; r?: Atur } | Tolak> {
    const kode = kodeKerja(v.kode);
    if (!kode) return ASING;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('otomatis'))`);
    const [r] = await tx.select().from(A).where(eq(A.kode, kode));
    return (r?.diubahPada.toISOString() ?? "") === (v.versi ?? "") ? { kode, r } : BERUBAH;
}
const simpan = (tx: Tx, kode: KodeKerja, isi: Partial<Atur>, a: AktorOtomatis, r?: Atur) => {
    const ubah = { ...isi, diubahNama: a.nama, diubahPada: new Date(Math.max(Date.now(), (r?.diubahPada.getTime() ?? 0) + 1)) };
    return tx.insert(A).values({ kode, ...ubah }).onConflictDoUpdate({ target: A.kode, set: ubah });
};
export async function simpanPemilik(v: Isian, a: AktorOtomatis): Promise<object | Tolak> {
    if (!a.atur) return tolak(403, "Akun Anda belum diberi izin mengatur pekerjaan otomatis.");
    return jalankan(async (tx) => {
        const d = await ambil(tx, v);
        if ("galat" in d) return d;
        const orang = new Map((await calon(tx)).map((o) => [o.id, o.nama])), pilih = (x: unknown) => { const id = teks(x, 100); return id ? { id, nama: orang.get(id) } : { id: null, nama: null }; }, pemilik = pilih(v.pemilikId), pic = pilih(v.picId);
        if (pemilik.nama === undefined || pic.nama === undefined) return tolak(400, "Orang yang dipilih belum diberi izin membuka Pekerjaan Otomatis, atau akunnya sudah dimatikan.");
        await simpan(tx, d.kode, { pemilikId: pemilik.id, pemilikNama: pemilik.nama, picId: pic.id, picNama: pic.nama }, a, d.r);
        await tulisJejak(tx, ENTITAS, d.kode, `Pemilik: ${pemilik.nama ?? "kosong"}. Penanggung jawab saat gagal: ${pic.nama ?? "kosong"}.`, a, { pemilikId: pemilik.id, picId: pic.id });
        return { kode: d.kode };
    });
}
export async function jeda(v: Isian, a: AktorOtomatis, hariIni: string): Promise<object | Tolak> {
    const alasan = teks(v.alasan, 300), sampai = tanggal(v.sampai);
    if (alasan.length < ALASAN_MIN) return tolak(400, "Tulis alasan menjedanya.");
    if (!sampai || sampai < hariIni || sampai > batasJeda(hariIni)) return tolak(400, `Pilih tanggal berjalan lagi, paling lama ${tanggalWita(batasJeda(hariIni))}.`);
    return jalankan(async (tx) => {
        const d = await ambil(tx, v);
        if ("galat" in d) return d;
        if (!kerja(d.kode).jeda) return tolak(409, "Pekerjaan ini menjaga data tetap benar, jadi tidak bisa dijeda dari sini.");
        if (!bolehJeda(d.kode, d.r, a)) return tolak(403, "Hanya pemilik atau penanggung jawabnya yang bisa menjeda.");
        await simpan(tx, d.kode, { jedaSejak: new Date(), jedaSampai: sampai, jedaAlasan: alasan, jedaNama: a.nama }, a, d.r);
        await tulisJejak(tx, ENTITAS, d.kode, `Dijeda sampai ${tanggalWita(sampai)}: ${alasan}`, a, { sampai });
        return { kode: d.kode };
    });
}
export async function lanjutkan(v: Isian, a: AktorOtomatis, hariIni: string): Promise<object | Tolak> {
    return jalankan(async (tx) => {
        const d = await ambil(tx, v);
        if ("galat" in d) return d;
        if (!bolehJeda(d.kode, d.r, a)) return tolak(403, "Hanya pemilik atau penanggung jawabnya yang bisa menjalankannya lagi.");
        if (!sedangJeda(d.r, hariIni)) return tolak(409, "Pekerjaan ini sudah berjalan lagi. Muat ulang layar.");
        await simpan(tx, d.kode, { jedaSejak: null, jedaSampai: null, jedaAlasan: "", jedaNama: null }, a, d.r);
        await tulisJejak(tx, ENTITAS, d.kode, "Dijalankan lagi", a, null);
        return { kode: d.kode };
    });
}
export const aktorOtomatis = (session: { user: { id: string; name?: string | null } }, izin: ReadonlySet<string>): AktorOtomatis => ({ id: session.user.id, nama: session.user.name ?? session.user.id, atur: izin.has(IZIN_OTOMATIS.atur) });
