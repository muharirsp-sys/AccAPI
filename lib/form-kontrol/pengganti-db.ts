/*
 * Tujuan: Pengganti sementara rute Sales yang berhalangan (owner 22 Des 2026; Q1043, Q1111–Q1114): SPV, SM, atau Admin memilih Sales pengganti untuk rentang
 *   tanggal. Pemilik pelanggan, nota, dan pencapaian tetap di Sales asal; petugas sebenarnya tercatat di ao_control_daily. SPV yang mengambil sendiri tidak
 *   perlu penugasan (akses tim sudah ada).
 * Caller: lib/form-kontrol/scope.ts (penggantiAktif), app/api/form-kontrol/pengganti/route.ts. Dependensi: lib/db, sales_profile, jks_master.
 * Main Functions: penggantiAktif, daftarPengganti, calonPengganti, tugaskanPengganti, cabutPengganti.
 * Side Effects: INSERT / UPDATE pengganti_kunjungan (dicabut, bukan dihapus). Tidak memindahkan JKS, nota, atau hitungan insentif.
 */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import type { GalatOrder } from "@/lib/order-cabang";
import { ALASAN_PENGGANTI, MAKS_HARI_PENGGANTI } from "./pengganti";
import { selisihHari } from "./saran-stok";

export type Digantikan = { salesCode: string; salesName: string; dari: string; sampai: string; principles: string[] };
/** Rute yang sedang digantikan akun ini hari itu (batas tanggal WITA). */
export async function penggantiAktif(userId: string, hariIni: string): Promise<Digantikan[]> {
    const r = await db.execute(sql`SELECT p.sales_code AS "salesCode", coalesce(max(sp.sales_name), p.sales_code) AS "salesName", to_char(min(p.dari), 'YYYY-MM-DD') AS dari, to_char(max(p.sampai), 'YYYY-MM-DD') AS sampai,
            array(SELECT DISTINCT j.principle FROM jks_master j WHERE j.sales_code = p.sales_code AND j.is_active AND j.principle <> '' ORDER BY 1) AS principles
        FROM pengganti_kunjungan p LEFT JOIN sales_profile sp ON sp.sales_code = p.sales_code
        WHERE p.petugas_id = ${userId} AND p.dicabut_pada IS NULL AND ${hariIni}::date BETWEEN p.dari AND p.sampai GROUP BY p.sales_code ORDER BY 2`);
    return r.rows as Digantikan[];
}

const milik = (kolom: ReturnType<typeof sql>, kode: string[] | null) => (kode === null ? sql`true` : sql`${kolom} = ANY(${sql.param(kode)}::text[])`);
export type BarisPengganti = { id: string; salesCode: string; salesName: string; petugasKode: string; petugasNama: string; dari: string; sampai: string; alasan: string; kunjungan: number };
/** Penugasan yang belum berakhir (termasuk mendatang) dalam cakupan, dengan jumlah kunjungan yang sudah dicatat petugas pengganti. */
export async function daftarPengganti(kode: string[] | null, hariIni: string): Promise<BarisPengganti[]> {
    const r = await db.execute(sql`SELECT p.id, p.sales_code AS "salesCode", coalesce((SELECT sales_name FROM sales_profile WHERE sales_code = p.sales_code LIMIT 1), p.sales_code) AS "salesName",
            p.petugas_kode AS "petugasKode", p.petugas_nama AS "petugasNama", to_char(p.dari, 'YYYY-MM-DD') AS dari, to_char(p.sampai, 'YYYY-MM-DD') AS sampai, p.alasan,
            (SELECT count(*)::int FROM ao_control_daily a WHERE a.sales_code = p.sales_code AND a.petugas_id = p.petugas_id AND a.checkin_at IS NOT NULL
                AND a.date BETWEEN to_char(p.dari, 'YYYY-MM-DD') AND to_char(p.sampai, 'YYYY-MM-DD')) AS kunjungan
        FROM pengganti_kunjungan p WHERE p.dicabut_pada IS NULL AND p.sampai >= ${hariIni}::date AND ${milik(sql`p.sales_code`, kode)} ORDER BY p.dari, 3`);
    return r.rows as BarisPengganti[];
}
/** Sales berakun dalam cakupan: yang bisa digantikan dan yang bisa menggantikan. */
export async function calonPengganti(kode: string[] | null) {
    const r = await db.execute(sql`SELECT sales_code AS kode, sales_name AS nama, (user_id IS NOT NULL AND user_id <> '') AS akun FROM sales_profile WHERE ${milik(sql`sales_code`, kode)} ORDER BY sales_name`);
    return r.rows as { kode: string; nama: string; akun: boolean }[];
}

const tolak = (status: number, kode: string, error: string) => ({ galat: { status, kode, error } satisfies GalatOrder });
export type IsianPengganti = { salesCode: string; petugasKode: string; dari: string; sampai: string; alasan: string };
const TGL = /^\d{4}-\d{2}-\d{2}$/;
// ponytail: divisi petugas boleh berbeda karena order web kunjungan mati (INPUT_WEB_JKS false). Sebelum dinyalakan: items/search, items/stok, dan
// orders/preview masih memakai cakupanCabang akun petugas, jadi order lintas divisi akan ditolak di sana.
export async function tugaskanPengganti(d: IsianPengganti & { cakupan: string[] | null; oleh: string; hariIni: string }): Promise<{ galat: GalatOrder } | { id: string }> {
    if (!TGL.test(d.dari) || !TGL.test(d.sampai) || Number.isNaN(Date.parse(d.dari)) || Number.isNaN(Date.parse(d.sampai))) return tolak(400, "TANGGAL_TIDAK_VALID", "Isi tanggal mulai dan selesai.");
    if (d.dari < d.hariIni) return tolak(400, "TANGGAL_LEWAT", "Penggantian tidak bisa dimulai sebelum hari ini.");
    const lama = selisihHari(d.dari, d.sampai);
    if (lama < 0 || lama >= MAKS_HARI_PENGGANTI) return tolak(400, "MASA_TIDAK_VALID", `Masa penggantian 1 sampai ${MAKS_HARI_PENGGANTI} hari.`);
    if (!ALASAN_PENGGANTI.some((a) => a.kode === d.alasan)) return tolak(400, "ALASAN_TIDAK_VALID", "Pilih alasan penggantian.");
    if (!d.salesCode || !d.petugasKode || d.salesCode === d.petugasKode) return tolak(400, "PETUGAS_TIDAK_VALID", "Pilih Sales yang digantikan dan Sales pengganti yang berbeda.");
    if (d.cakupan !== null && !(d.cakupan.includes(d.salesCode) && d.cakupan.includes(d.petugasKode))) return tolak(403, "DI_LUAR_TIM", "Kedua Sales harus ada di tim Anda.");
    return db.transaction(async (tx) => {
        // Kunci kedua kode, urut tetap: dua penugasan serentak yang bertukar peran tidak saling melewati pemeriksaan tumpang tindih.
        for (const k of [d.salesCode, d.petugasKode].sort()) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('pengganti_kunjungan'), hashtext(${k}))`);
        const orang = (await tx.execute(sql`SELECT sales_code AS kode, sales_name AS nama, user_id AS akun FROM sales_profile WHERE sales_code IN (${d.salesCode}, ${d.petugasKode})`)).rows as { kode: string; nama: string; akun: string | null }[];
        const petugas = orang.find((o) => o.kode === d.petugasKode);
        if (!orang.some((o) => o.kode === d.salesCode) || !petugas) return tolak(404, "SALES_TIDAK_ADA", "Sales tidak ditemukan di Struktur Tim.");
        if (!petugas.akun) return tolak(409, "PETUGAS_TANPA_AKUN", `${petugas.nama} belum punya akun, jadi belum bisa menggantikan.`);
        const bentrok = (await tx.execute(sql`SELECT sales_code AS kode, petugas_nama AS nama FROM pengganti_kunjungan WHERE dicabut_pada IS NULL AND sales_code IN (${d.salesCode}, ${d.petugasKode})
            AND dari <= ${d.sampai}::date AND sampai >= ${d.dari}::date LIMIT 1`)).rows[0] as { kode: string; nama: string } | undefined;
        if (bentrok) return bentrok.kode === d.salesCode ? tolak(409, "SUDAH_DIGANTIKAN", `Rute ini sudah digantikan ${bentrok.nama} pada tanggal itu. Akhiri dulu penggantian itu.`)
            : tolak(409, "PETUGAS_BERHALANGAN", `${petugas.nama} sendiri sedang digantikan pada tanggal itu.`);
        const id = randomUUID();
        await tx.execute(sql`INSERT INTO pengganti_kunjungan (id, sales_code, petugas_id, petugas_kode, petugas_nama, dari, sampai, alasan, dibuat_oleh)
            VALUES (${id}, ${d.salesCode}, ${petugas.akun}, ${d.petugasKode}, ${petugas.nama}, ${d.dari}::date, ${d.sampai}::date, ${d.alasan}, ${d.oleh})`);
        return { id };
    });
}
/** Akhiri sekarang juga; kunjungan yang sudah dicatat tetap. */
export async function cabutPengganti(id: string, cakupan: string[] | null, oleh: string): Promise<{ galat: GalatOrder } | { id: string }> {
    const r = await db.execute(sql`UPDATE pengganti_kunjungan SET dicabut_oleh = ${oleh}, dicabut_pada = now() WHERE id = ${id} AND dicabut_pada IS NULL AND ${milik(sql`sales_code`, cakupan)} RETURNING id`);
    return r.rows.length ? { id } : tolak(404, "PENGGANTIAN_TIDAK_ADA", "Penggantian ini sudah berakhir atau tidak ditemukan.");
}
