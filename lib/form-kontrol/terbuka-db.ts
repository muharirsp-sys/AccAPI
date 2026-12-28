/*
 * Tujuan: Kunjungan yang sudah check-in tetapi belum check-out oleh satu akun pada satu hari (owner 28 Des 2026).
 * Caller: app/api/form-kontrol/kunjungan-terbuka/route.ts, ./db.ts (saveCheckin). Uji: ./fk-msm2-pg.test.ts.
 * Dependensi: db/schema, ./terbuka (tipe).
 * Main Functions: kunjunganTerbuka.
 * Side Effects: membaca ao_control_daily, kunjungan_susulan, jks_master, kunjungan_luar_rute.
 *
 * Menurut petugasnya, bukan kode salesnya: kunjungan yang dicatat SPV atas nama Sales tidak mengunci Sales itu, dan pengganti sementara terkunci di
 * kunjungan yang dijalankannya. Yang sudah dikirim ke SPV sebagai kunjungan susulan tidak bisa diselesaikan Sales lagi, jadi tidak dihitung. Begitu juga
 * toko yang barisnya sudah tidak ada di JKS maupun kunjungan luar rute: layarnya tidak terbuka (getVisitDetail), jadi mengunci Sales tanpa jalan keluar.
 */
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { db } from "@/lib/db";
import { aoControlDaily as a, kunjunganSusulan as s } from "@/db/schema";
import type { KunjunganTerbuka } from "./terbuka";

export async function kunjunganTerbuka(q: Pick<typeof db, "select">, petugasId: string, tanggal: string): Promise<KunjunganTerbuka[]> {
    const rows = await q.select({
        salesCode: a.salesCode, custCode: a.custCode, principle: a.principle, date: a.date, sejak: a.checkinAt,
        // Nama kolom ditulis lengkap: di kolom select, Drizzle menulis ${a.custCode} tanpa nama tabel, sehingga terbaca sebagai kolom tabel di dalamnya.
        custName: sql<string | null>`COALESCE((SELECT j.cust_name FROM jks_master j WHERE j.cust_code = ao_control_daily.cust_code AND j.sales_code = ao_control_daily.sales_code AND j.principle = ao_control_daily.principle LIMIT 1),
            (SELECT l.cust_name FROM kunjungan_luar_rute l WHERE l.cust_code = ao_control_daily.cust_code AND l.sales_code = ao_control_daily.sales_code AND l.principle = ao_control_daily.principle AND l.tanggal::text = ao_control_daily.date AND l.dibatalkan_pada IS NULL LIMIT 1))`,
    }).from(a).where(and(eq(a.petugasId, petugasId), eq(a.date, tanggal), isNotNull(a.checkinAt), isNull(a.checkoutAt),
        sql`NOT EXISTS (SELECT 1 FROM ${s} WHERE ${s.salesCode} = ${a.salesCode} AND ${s.custCode} = ${a.custCode} AND ${s.principle} = ${a.principle} AND ${s.tanggal}::text = ${a.date})`))
        .orderBy(asc(a.checkinAt));
    return rows.flatMap((r) => (r.custName === null ? [] : [{ ...r, custName: r.custName, sejak: r.sejak!.toISOString() }]));
}
