/*
 * Tujuan: Rencana kunjungan harian per Sales (P0.6; owner Q390, Q398, Q1165, Q1166): jumlah toko, kunjungan terjadwal, dan target JKS yang berlaku pada tanggal itu,
 *   dicatat tiap malam. Mutasi rute atau target di tengah bulan jadi terlihat dan tidak mengubah rencana tanggal yang sudah lewat.
 * Caller: lib/form-kontrol/item-super-db (jadwal malam), lib/kpi-sales-db. Dependensi: lib/db, form-kontrol/constants (terjadwalPada), form-kontrol/saran-stok (tambahHari).
 * Main Functions: catatRencana, bacaRencana. Side Effects: catatRencana INSERT rencana_kunjungan_hari (tidak pernah menimpa). Tidak memanggil Accurate.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { terjadwalPada } from "@/lib/form-kontrol/constants";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";

/** Malam yang terlewat (server mati) diisi dari JKS sekarang, paling jauh sekian hari; lebih tua dibiarkan kosong dan dibaca sebagai perkiraan. */
const MUNDUR_MAKS = 7;
export type RencanaHari = { tanggal: string; toko: number; terjadwal: number; target: number };

async function jksAktif(kode: readonly string[] | null) {
    return (await db.execute(sql`SELECT sales_code AS kode, principle, hari_kunjungan AS hari, minggu_pattern AS pola, count(*)::int AS n, coalesce(sum(target_toko) FILTER (WHERE target_toko > 0), 0)::float8 AS target
        FROM jks_master WHERE is_active AND ${kode === null ? sql`true` : sql`sales_code = ANY(${sql.param([...kode])}::text[])`} GROUP BY 1, 2, 3, 4`)).rows as { kode: string; principle: string; hari: string | null; pola: string; n: number; target: number }[];
}
const susun = (jks: Awaited<ReturnType<typeof jksAktif>>, tanggal: string, kunci: (j: (typeof jks)[number]) => string) => {
    const cocok = terjadwalPada(tanggal), per = new Map<string, RencanaHari>();
    for (const j of jks) {
        const r = per.get(kunci(j)) ?? { tanggal, toko: 0, terjadwal: 0, target: 0 };
        per.set(kunci(j), { ...r, toko: r.toko + j.n, terjadwal: r.terjadwal + (cocok({ hariKunjungan: j.hari, mingguPattern: j.pola }) ? j.n : 0), target: r.target + j.target });
    }
    return per;
};

/** Catat semua tanggal yang belum tercatat sampai kemarin. JKS kosong = sedang diganti: tidak dicatat, supaya bukan nol. */
export async function catatRencana(hariIni: string): Promise<number> {
    const { rows: [a] } = await db.execute(sql`SELECT to_char(max(tanggal), 'YYYY-MM-DD') AS akhir FROM rencana_kunjungan_hari`), akhir = a.akhir as string | null;
    const kemarin = tambahHari(hariIni, -1), batas = tambahHari(hariIni, -MUNDUR_MAKS), lanjut = akhir ? tambahHari(akhir, 1) : kemarin;
    let t = lanjut < batas ? batas : lanjut;
    if (t > kemarin) return 0;
    const jks = await jksAktif(null), baris: (RencanaHari & { sales_code: string; principle: string })[] = [];
    for (; jks.length > 0 && t <= kemarin; t = tambahHari(t, 1)) for (const [k, r] of susun(jks, t, (j) => JSON.stringify([j.kode, j.principle]))) {
        const [sales_code, principle] = JSON.parse(k) as [string, string];
        baris.push({ sales_code, principle, ...r });
    }
    if (!baris.length) return 0;
    return (await db.execute(sql`INSERT INTO rencana_kunjungan_hari (tanggal, sales_code, principle, toko, terjadwal, target)
        SELECT tanggal, sales_code, principle, toko, terjadwal, round(target, 2) FROM jsonb_to_recordset(${JSON.stringify(baris)}::jsonb) AS x(tanggal date, sales_code text, principle text, toko int, terjadwal int, target numeric)
        ON CONFLICT DO NOTHING`)).rowCount ?? 0;
}

/**
 * Rencana per Sales per tanggal. Tanggal yang tercatat memakai catatannya (Sales tanpa baris pada tanggal tercatat = belum punya rute hari itu, jadi nol);
 * hari ini memakai JKS sekarang; tanggal lama yang tidak tercatat juga memakai JKS sekarang tetapi `perkiraan`.
 */
export async function bacaRencana(kode: readonly string[], dari: string, hariIni: string): Promise<{ untuk: (kode: string, tanggal: string) => RencanaHari & { perkiraan: boolean }; tercatat: (kode: string) => RencanaHari[] }> {
    const [c, h, jks] = await Promise.all([
        db.execute(sql`SELECT to_char(tanggal, 'YYYY-MM-DD') AS tanggal, sales_code AS kode, sum(toko)::int AS toko, sum(terjadwal)::int AS terjadwal, sum(target)::float8 AS target FROM rencana_kunjungan_hari
            WHERE tanggal BETWEEN ${dari}::date AND ${hariIni}::date AND sales_code = ANY(${sql.param([...kode])}::text[]) GROUP BY 1, 2 ORDER BY 1`),
        db.execute(sql`SELECT DISTINCT to_char(tanggal, 'YYYY-MM-DD') AS tanggal FROM rencana_kunjungan_hari WHERE tanggal BETWEEN ${dari}::date AND ${hariIni}::date`),
        jksAktif(kode),
    ]);
    const catatan = new Map((c.rows as (RencanaHari & { kode: string })[]).map(({ kode: k, ...r }) => [`${k}|${r.tanggal}`, r])), hari = new Set((h.rows as { tanggal: string }[]).map((x) => x.tanggal));
    const kini = new Map<string, Map<string, RencanaHari>>(), nol = (tanggal: string): RencanaHari => ({ tanggal, toko: 0, terjadwal: 0, target: 0 });
    return {
        untuk: (k, t) => {
            if (hari.has(t)) return { ...(catatan.get(`${k}|${t}`) ?? nol(t)), perkiraan: false };
            if (!kini.has(t)) kini.set(t, susun(jks, t, (j) => j.kode));
            return { ...(kini.get(t)!.get(k) ?? nol(t)), perkiraan: t < hariIni };
        },
        tercatat: (k) => [...hari].sort().map((t) => catatan.get(`${k}|${t}`) ?? nol(t)),
    };
}
