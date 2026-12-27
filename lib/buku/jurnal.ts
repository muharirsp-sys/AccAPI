/*
 * Tujuan: Jurnal yang dibuat orang beserta akunnya dan alasan perlu dilihat lebih teliti (owner Q560, Q561, Q564). Akun yang biasa dipakai dihitung dari jurnal lain yang sejenis di divisi yang sama; divisi yang jurnalnya masih sedikit tidak dinilai.
 * Caller: ./lihat, lib/periksa/uji. Uji: ./buku-pg.test.ts. Dependensi: ./aturan, ./setelan. Main Functions: muatJurnal. Side Effects: SELECT saja.
 */
import { sql } from "drizzle-orm";
import { baris } from "@/lib/gudang/db";
import { sidikJurnal, tandaJurnal, type AturanAkun, type BarisAkun, type JenisJurnal } from "./aturan";

/** Jurnal sejenis sesedikit ini belum cukup untuk menyebut akun yang tidak biasa. */
const CUKUP = 20;
export type Jurnal = { id: number; tanggal: string; nomor: string; jenis: JenisJurnal; divisi: string; total: number; ket: string; dibuat: string | null; diubah: string | null; baris: BarisAkun[] | null; tanda: string[]; sidik: string; periksa: { hasil: "sesuai" | "salah"; catatan: string; oleh: string; pada: string; /** Jurnalnya belum berubah sejak diperiksa. */ berlaku: boolean } | null };
export async function muatJurnal(dari: string, sampai: string, jenis: readonly JenisJurnal[], perantara: ReadonlySet<string>): Promise<Jurnal[]> {
    const pilih = sql`${`{${jenis.join(",")}}`}::text[]`, masa = sql`d.tanggal BETWEEN ${dari}::date AND ${sampai}::date AND d.jenis = ANY(${pilih})`;
    const [rows, isi, biasa, aturan] = await Promise.all([
        baris<Omit<Jurnal, "baris" | "tanda" | "sidik" | "periksa"> & { terbaca: boolean; periksa: { hasil: "sesuai" | "salah"; catatan: string; oleh: string; pada: string; sidik: string } | null }>(sql`SELECT d.id::float8 AS id, d.tanggal::text AS tanggal, d.nomor, d.jenis, d.divisi, d.total::float8 AS total, d.ket, to_char(d.dibuat_pada AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS dibuat,
            to_char(d.diubah_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS diubah, d.isi_total IS NOT NULL AS terbaca, p.isi AS periksa
            FROM jurnal_daftar d LEFT JOIN LATERAL (SELECT jsonb_build_object('hasil', hasil, 'catatan', catatan, 'oleh', oleh_nama, 'pada', to_char(pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'sidik', sidik) AS isi FROM jurnal_periksa WHERE jurnal_id = d.id ORDER BY pada DESC LIMIT 1) p ON true WHERE ${masa} ORDER BY d.tanggal DESC, d.id DESC`),
        baris<{ id: number } & BarisAkun>(sql`SELECT i.jurnal_id::float8 AS id, i.akun, coalesce(a.nama, '') AS nama, coalesce(a.jenis, '') AS jenis, i.nilai::float8 AS nilai FROM jurnal_daftar d JOIN jurnal_isi i ON i.jurnal_id = d.id LEFT JOIN akun_saldo a ON a.akun = i.akun AND a.tanggal = (SELECT max(tanggal) FROM akun_saldo) WHERE ${masa} ORDER BY i.jurnal_id, i.urut`),
        baris<{ jenis: string; divisi: string; akun: string | null; n: number }>(sql`SELECT d.jenis, d.divisi, i.akun, count(DISTINCT d.id)::int AS n FROM jurnal_daftar d JOIN jurnal_isi i ON i.jurnal_id = d.id WHERE d.jenis = ANY(${pilih}) GROUP BY GROUPING SETS ((d.jenis, d.divisi, i.akun), (d.jenis, d.divisi))`),
        baris<AturanAkun>(sql`SELECT kata, divisi, akun, mulai::text AS mulai, sampai::text AS sampai FROM akun_aturan WHERE status = 'berlaku'`)]);
    const per = new Map<number, BarisAkun[]>(), kelompok = new Map<string, { n: number; akun: Set<string> }>();
    for (const { id, ...b } of isi) per.set(id, [...(per.get(id) ?? []), b]);
    for (const b of biasa) { const k = `${b.jenis}|${b.divisi}`, g = kelompok.get(k) ?? { n: 0, akun: new Set<string>() }; if (b.akun === null) g.n = b.n; else if (b.n > 1) g.akun.add(b.akun); kelompok.set(k, g); }
    return rows.map(({ terbaca, periksa, ...r }) => {
        const barisnya = terbaca ? per.get(r.id) ?? [] : null, g = kelompok.get(`${r.jenis}|${r.divisi}`), sidik = sidikJurnal(r.total, r.diubah);
        return { ...r, baris: barisnya, sidik, tanda: tandaJurnal({ ...r, baris: barisnya }, g && g.n >= CUKUP ? g.akun : null, aturan, perantara), periksa: periksa && { hasil: periksa.hasil, catatan: periksa.catatan, oleh: periksa.oleh, pada: periksa.pada, berlaku: periksa.sidik === sidik } };
    });
}
