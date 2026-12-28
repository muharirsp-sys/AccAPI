/*
 * Tujuan: Saringan rentang tanggal faktur yang MEMAKAI INDEKS. `sales_invoice.trans_date` adalah teks dd/MM/yyyy dari Accurate (produksi
 *   19 Des 2026: 302.376 baris, semuanya berbentuk itu), jadi `to_date(trans_date, …)` atau `LIKE '%/MM/YYYY'` selalu memindai seluruh tabel.
 *   Rentang diubah menjadi DAFTAR tanggal dd/MM/yyyy dan dicari dengan `= ANY(...)` lewat indeks idx_sales_invoice_trans_date yang sudah ada.
 *   Terukur di produksi (Drop Size Desember 2026, 12.863 faktur): LIKE '%/12/2026' 527 ms -> daftar tanggal 135 ms.
 * Caller: promo-recap, principal-order/validate, laporan-sales/drop-size, cron webhook-backfill.
 * Dependensi: drizzle-orm, db/schema salesInvoiceCache.
 * Main Functions: daftarTanggalFaktur, fakturDalamRentang.
 * Side Effects: tidak ada.
 */
import { and, gte, lte, sql, type SQL } from "drizzle-orm";
import { salesInvoiceCache } from "@/db/schema";

/** Rentang lebih panjang dari ini (±3 tahun) kembali ke to_date(): daftar terlalu panjang tidak lagi lebih murah daripada memindai. */
export const HARI_MAKS = 1100;
/** Tanpa batas atas, faktur bertanggal sampai sekian hari SESUDAH hari ini masih ikut (faktur bertanggal maju). */
const HARI_MAJU = 31;
const SEHARI = 86_400_000;

function utc(iso: string): number {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    const t = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
    // Bentuk lain atau tanggal mustahil (2026-02-31) DITOLAK supaya tidak diam-diam menjadi rentang lain.
    if (!m || new Date(t).toISOString().slice(0, 10) !== iso) throw new Error(`Tanggal harus YYYY-MM-DD yang sah: ${String(iso).slice(0, 20)}`);
    return t;
}

/** Tanggal `dari`..`sampai` (ISO, inklusif) dalam bentuk Accurate dd/MM/yyyy; null = rentang lebih dari HARI_MAKS hari. */
export function daftarTanggalFaktur(dari: string, sampai: string): string[] | null {
    const a = utc(dari), b = utc(sampai);
    if (b < a) return [];
    if ((b - a) / SEHARI + 1 > HARI_MAKS) return null;
    const hasil: string[] = [];
    for (let t = a; t <= b; t += SEHARI) {
        const d = new Date(t).toISOString();
        hasil.push(`${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`);
    }
    return hasil;
}

/**
 * Faktur bertanggal `dari`..`sampai` (ISO, inklusif). `sampai` kosong = sampai HARI_MAJU hari sesudah `kini` (bawaan hari ini).
 * Rentang kosong = tidak ada baris; rentang sangat panjang = to_date() seperti semula.
 */
export function fakturDalamRentang(dari: string, sampai?: string | null, kini: Date = new Date()): SQL {
    const akhir = sampai || new Date(Date.UTC(kini.getUTCFullYear(), kini.getUTCMonth(), kini.getUTCDate()) + HARI_MAJU * SEHARI).toISOString().slice(0, 10);
    const hari = daftarTanggalFaktur(dari, akhir);
    if (hari === null) {
        const tgl = sql`to_date(${salesInvoiceCache.transDate}, 'DD/MM/YYYY')`;
        return sampai ? and(gte(tgl, sql`${dari}::date`), lte(tgl, sql`${sampai}::date`))! : gte(tgl, sql`${dari}::date`);
    }
    if (hari.length === 0) return sql`false`;
    return sql`${salesInvoiceCache.transDate} = ANY(${sql.param(hari)}::text[])`;
}
