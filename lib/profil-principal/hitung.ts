/*
 * Tujuan: Angka tiap principal disiapkan di belakang layar (owner 24 Des: data siap sebelum dibuka): penjualan, harga pokok, retur, dan pembelian per bulan dan per rentang bergulir, lalu 28 dan 90 hari terakhir tiap barang.
 *   Semuanya turunan salinan Accurate (faktur, retur, LPB, stok). Harga pokok = harga LPB terakhir barang itu; barang tanpa harga dihitung terpisah (dpp_pokok) supaya margin tidak pernah memakai angka nol.
 *   Dasar hitungannya kemarin, karena faktur hari ini belum lengkap.
 * Caller: lib/dana/jadwal. Uji: ./profil-pg.test.ts. Dependensi: ./peta, lib/kas/ramal (tokoSql), lib/gudang/cermin (tandai). Main Functions: susunPeriode, hitungPrincipal. Side Effects: tulis ulang principal_angka dan principal_barang dalam satu transaksi.
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { tokoSql } from "@/lib/kas/ramal";
import { milikSql, muatPeta, type Peta } from "./peta";

export type Periode = { periode: string; dari: string; sampai: string };
/** Enam bulan kalender yang sudah lewat dan bulan berjalan, lalu rentang bergulir sampai `dasar`. '28h-1' = 28 hari sebelum 28 hari terakhir. */
export function susunPeriode(dasar: string): Periode[] {
    const [y, m] = dasar.split("-").map(Number), akhir = (t: number, b: number) => new Date(Date.UTC(t, b, 0)).toISOString().slice(0, 10);
    const bulan = Array.from({ length: 7 }, (_, i) => { const d = new Date(Date.UTC(y, m - 1 - (6 - i), 1)), k = d.toISOString().slice(0, 7); return { periode: k, dari: `${k}-01`, sampai: k === dasar.slice(0, 7) ? dasar : akhir(d.getUTCFullYear(), d.getUTCMonth() + 1) }; });
    const gulir = (n: number, berapa: number) => Array.from({ length: berapa }, (_, i) => ({ periode: `${n}h${i ? `-${i}` : ""}`, dari: tambahHari(dasar, -n * (i + 1) + 1), sampai: tambahHari(dasar, -n * i) }));
    return [...bulan, ...gulir(1, 2), ...gulir(7, 2), ...gulir(28, 4)];
}
const hargaSql = sql`harga AS MATERIALIZED (SELECT DISTINCT ON (item_no) item_no, harga FROM gudang_lpb WHERE harga > 0 ORDER BY item_no, tanggal DESC, lpb_id DESC)`;
/** Retur per barang; hanya retur yang rinciannya sudah dibaca dan jumlahnya masih sama dengan dokumennya. */
const returSql = (sejak: string) => sql`balik AS MATERIALIZED (SELECT to_date(r.trans_date, 'DD/MM/YYYY') AS tanggal, e ->> 'no' AS item_no, sum((e ->> 'dpp')::numeric) AS dpp FROM sales_return r JOIN retur_barang b ON b.retur_id = r.id AND abs(b.total - coalesce(r.total_amount, 0)) < 0.01 CROSS JOIN LATERAL jsonb_array_elements(b.barang) e
    WHERE to_date(r.trans_date, 'DD/MM/YYYY') >= ${sejak}::date GROUP BY 1, 2)`;
/** Satu toko memakai beberapa kode pelanggan. Dihitung sekali per kode, bukan sekali per baris penjualan. */
const kodeToko = (dari: string, sampai: string) => sql`SELECT customer_no, ${tokoSql(sql`customer_no`)} AS toko FROM (SELECT DISTINCT customer_no FROM omzet_barang_hari WHERE tanggal BETWEEN ${dari}::date AND ${sampai}::date) x`;
export function angkaSql(peta: Pick<Peta, "pemasok">, periode: readonly Periode[]): SQL {
    const awal = periode.map((p) => p.dari).sort()[0], akhir = periode.map((p) => p.sampai).sort().at(-1)!;
    return sql`WITH ${milikSql(peta)}, ${hargaSql}, ${returSql(awal)},
        p AS (SELECT * FROM (VALUES ${sql.join(periode.map((x) => sql`(${x.periode}::text, ${x.dari}::date, ${x.sampai}::date)`), sql`, `)}) v(periode, dari, sampai)),
        toko AS MATERIALIZED (${kodeToko(awal, akhir)}),
        hari AS MATERIALIZED (SELECT m.principal, o.tanggal, o.item_no, sum(o.dpp) AS dpp, sum(coalesce(o.bruto, o.dpp)) AS bruto, sum(o.qty) AS qty FROM omzet_barang_hari o JOIN milik m ON m.item_no = o.item_no WHERE o.tanggal BETWEEN ${awal}::date AND ${akhir}::date GROUP BY 1, 2, 3),
        beli_toko AS MATERIALIZED (SELECT DISTINCT m.principal, o.tanggal, t.toko FROM omzet_barang_hari o JOIN milik m ON m.item_no = o.item_no JOIN toko t ON t.customer_no = o.customer_no WHERE o.tanggal BETWEEN ${awal}::date AND ${akhir}::date AND o.dpp > 0),
        ramai AS (SELECT principal, periode, count(*) AS toko FROM (SELECT DISTINCT h.principal, p.periode, h.toko FROM p JOIN beli_toko h ON h.tanggal BETWEEN p.dari AND p.sampai) x GROUP BY 1, 2),
        jual AS (SELECT h.principal, p.periode, sum(h.dpp) AS dpp, sum(h.bruto) AS bruto, sum(h.dpp) FILTER (WHERE g.harga IS NOT NULL) AS dpp_pokok, sum(h.qty * g.harga) AS pokok, count(DISTINCT h.item_no) FILTER (WHERE h.dpp > 0) AS barang
            FROM p JOIN hari h ON h.tanggal BETWEEN p.dari AND p.sampai LEFT JOIN harga g ON g.item_no = h.item_no GROUP BY 1, 2),
        kembali AS (SELECT m.principal, p.periode, sum(b.dpp) AS retur FROM p JOIN balik b ON b.tanggal BETWEEN p.dari AND p.sampai JOIN milik m ON m.item_no = b.item_no GROUP BY 1, 2),
        beli AS (SELECT m.principal, p.periode, sum(g.jumlah * g.harga) AS beli FROM p JOIN gudang_lpb g ON g.tanggal BETWEEN p.dari AND p.sampai JOIN milik m ON m.item_no = g.item_no GROUP BY 1, 2)
        SELECT r.code AS principal, p.periode, p.dari, p.sampai, coalesce(j.dpp, 0) AS dpp, coalesce(j.bruto, 0) AS bruto, coalesce(j.dpp_pokok, 0) AS dpp_pokok, coalesce(j.pokok, 0) AS pokok, coalesce(t.toko, 0) AS toko, coalesce(j.barang, 0) AS barang, coalesce(k.retur, 0) AS retur, coalesce(b.beli, 0) AS pembelian
        FROM principal r CROSS JOIN p LEFT JOIN jual j ON j.principal = r.code AND j.periode = p.periode LEFT JOIN ramai t ON t.principal = r.code AND t.periode = p.periode LEFT JOIN kembali k ON k.principal = r.code AND k.periode = p.periode LEFT JOIN beli b ON b.principal = r.code AND b.periode = p.periode
        WHERE r.is_active OR j.dpp IS NOT NULL OR b.beli IS NOT NULL`;
}
export function barangSql(peta: Pick<Peta, "pemasok">, dasar: string): SQL {
    const h = (n: number) => sql`${tambahHari(dasar, -n)}::date`;
    return sql`WITH ${milikSql(peta)}, ${hargaSql}, ${returSql(tambahHari(dasar, -89))},
        toko AS MATERIALIZED (${kodeToko(tambahHari(dasar, -111), dasar)}),
        jual AS (SELECT o.item_no, t.toko, sum(o.dpp) FILTER (WHERE o.tanggal > ${h(28)}) AS d1, sum(o.dpp) FILTER (WHERE o.tanggal > ${h(56)} AND o.tanggal <= ${h(28)}) AS d2, sum(o.dpp) FILTER (WHERE o.tanggal > ${h(90)}) AS d90, sum(o.qty) FILTER (WHERE o.tanggal > ${h(28)}) AS q1,
            coalesce(sum(o.dpp) FILTER (WHERE o.tanggal <= ${h(28)}), 0) AS dulu FROM omzet_barang_hari o JOIN toko t ON t.customer_no = o.customer_no WHERE o.tanggal > ${h(112)} AND o.tanggal <= ${dasar}::date GROUP BY 1, 2),
        per AS (SELECT item_no, sum(d1) AS d1, sum(d2) AS d2, sum(d90) AS d90, sum(q1) AS q1, count(*) FILTER (WHERE d1 > 0) AS t1, count(*) FILTER (WHERE dulu > 0 AND coalesce(d1, 0) <= 0) AS henti FROM jual GROUP BY 1),
        rak AS (SELECT item_no, sum(greatest(jumlah, 0)) AS n FROM gudang_stok GROUP BY 1), masuk AS (SELECT item_no, max(tanggal) AS t FROM gudang_lpb GROUP BY 1), rt AS (SELECT item_no, sum(dpp) AS n FROM balik WHERE tanggal <= ${dasar}::date GROUP BY 1)
        SELECT m.item_no, m.principal, m.nama, coalesce(j.d1, 0) AS dpp28, coalesce(j.d2, 0) AS dpp28_lalu, coalesce(j.q1, 0) AS qty28, coalesce(j.t1, 0) AS toko28, coalesce(j.henti, 0) AS toko_berhenti, coalesce(j.d90, 0) AS dpp90, coalesce(r.n, 0) AS retur90, g.harga,
            greatest(coalesce(m.quantity, 0), 0)::numeric + coalesce(k.n, 0) AS stok, l.t AS lpb_akhir
        FROM milik m LEFT JOIN per j ON j.item_no = m.item_no LEFT JOIN harga g ON g.item_no = m.item_no LEFT JOIN rak k ON k.item_no = m.item_no LEFT JOIN masuk l ON l.item_no = m.item_no LEFT JOIN rt r ON r.item_no = m.item_no
        WHERE j.item_no IS NOT NULL OR l.t IS NOT NULL OR greatest(coalesce(m.quantity, 0), 0)::numeric + coalesce(k.n, 0) > 0`;
}
export async function hitungPrincipal(dasar: string): Promise<{ angka: number; barang: number }> {
    const peta = await muatPeta();
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('principal_angka'))`);
        await tx.execute(sql`SET LOCAL work_mem = '48MB'`);
        await tx.execute(sql`DELETE FROM principal_angka`);
        await tx.execute(sql`DELETE FROM principal_barang`);
        const a = await tx.execute(sql`INSERT INTO principal_angka (principal, periode, dari, sampai, dpp, bruto, dpp_pokok, pokok, toko, barang, retur, pembelian, dihitung_pada) SELECT x.*, now() FROM (${angkaSql(peta, susunPeriode(dasar))}) x`);
        const b = await tx.execute(sql`INSERT INTO principal_barang (item_no, principal, nama, dpp28, dpp28_lalu, qty28, toko28, toko_berhenti, dpp90, retur90, harga, stok, lpb_akhir, dihitung_pada) SELECT x.*, now() FROM (${barangSql(peta, dasar)}) x`);
        return { angka: a.rowCount ?? 0, barang: b.rowCount ?? 0 };
    });
}
