/*
 * Tujuan: Untung tiap divisi dibanding uang yang tertahan untuk menjalankannya (owner Q302): untung kotor 28 hari terakhir dan modal kerja rata-rata tiga bulan terakhir (piutang ditambah persediaan dikurangi utang ke principal).
 * Caller: app/api/manajemen. Uji: ./manajemen-pg.test.ts. Dependensi: laba_angka, kas_modal (dihitung lib/kas/ramal). Main Functions: untungModal. Side Effects: DB read.
 */
import { sql } from "drizzle-orm";
import { baris } from "@/lib/gudang/db";

export type BarisUntungModal = { divisi: string; bersih: number; untung: number; piutang: number; persediaan: number; utang: number; modal: number; /** Untung 28 hari dibagi modal; null = tidak ada uang sendiri yang tertahan. */ hasil: number | null; /** Untungnya di atas rata-rata divisi yang menjual, tetapi hasil modalnya di bawah seluruh perusahaan. */ berat: boolean };
/** Yang modalnya ada tetapi 28 hari ini tidak menjual apa-apa tetap ikut: uangnya tetap tertahan, dan jumlahnya harus sama dengan seluruh perusahaan. */
export async function untungModal(): Promise<{ bulan: number; rows: BarisUntungModal[]; semua: BarisUntungModal | null }> {
    const r = await baris<Omit<BarisUntungModal, "modal" | "hasil" | "berat"> & { bulan: number }>(sql`WITH b AS (SELECT DISTINCT bulan FROM kas_modal ORDER BY bulan DESC LIMIT 3), n AS (SELECT count(*)::int AS n FROM b),
        m AS (SELECT divisi, sum(piutang) / (SELECT n FROM n) AS piutang, sum(persediaan) / (SELECT n FROM n) AS persediaan, sum(utang) / (SELECT n FROM n) AS utang FROM kas_modal WHERE bulan IN (SELECT bulan FROM b) GROUP BY 1),
        l AS (SELECT kunci AS divisi, dpp - retur AS bersih, dpp - retur - (pokok - retur_pokok) AS untung FROM laba_angka WHERE periode = '28' AND tingkat = 'divisi')
        SELECT divisi, COALESCE(l.bersih, 0)::float8 AS bersih, COALESCE(l.untung, 0)::float8 AS untung, m.piutang::float8 AS piutang, m.persediaan::float8 AS persediaan, m.utang::float8 AS utang, (SELECT n FROM n) AS bulan FROM m LEFT JOIN l USING (divisi) WHERE EXISTS (SELECT 1 FROM l) AND (l.divisi IS NOT NULL OR m.piutang <> 0 OR m.persediaan <> 0 OR m.utang <> 0) ORDER BY untung DESC, divisi`);
    if (!r.length) return { bulan: 0, rows: [], semua: null };
    const lengkap = ({ divisi, bersih, untung, piutang, persediaan, utang }: (typeof r)[number]): BarisUntungModal => { const modal = piutang + persediaan - utang; return { divisi: divisi === "?" ? "Divisi belum diketahui" : divisi, bersih, untung, piutang, persediaan, utang, modal, hasil: modal > 0 ? untung / modal : null, berat: false }; };
    const jumlah = (k: "bersih" | "untung" | "piutang" | "persediaan" | "utang") => r.reduce((t, x) => t + x[k], 0);
    const semua = lengkap({ divisi: "", bersih: jumlah("bersih"), untung: jumlah("untung"), piutang: jumlah("piutang"), persediaan: jumlah("persediaan"), utang: jumlah("utang"), bulan: r[0].bulan }), rata = semua.untung / Math.max(1, r.filter((x) => x.bersih !== 0).length);
    return { bulan: r[0].bulan, semua, rows: r.map(lengkap).map((x) => ({ ...x, berat: x.untung >= rata && x.hasil !== null && semua.hasil !== null && x.hasil < semua.hasil })) };
}
export type IsiUntungModal = Awaited<ReturnType<typeof untungModal>>;
