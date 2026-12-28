/*
 * Tujuan: Perkiraan penjualan sampai principal, kategori, barang, toko, dan kota (owner Q324), serta hal yang ikut memengaruhinya (Q325, Q326). Dihitung di belakang layar supaya layarnya langsung terisi.
 * Caller: ./jadwal (hitungRinci), app/api/manajemen (perkiraanRinci, pengaruh). Uji: ./manajemen-pg.test.ts, ./aturan.test.ts (ramalRinci). Dependensi: ./ramal, ./hitung (tokoSql lewat lib/kas/ramal), lib/profil-principal/peta, lib/stok/db.
 * Main Functions: hitungRinci, perkiraanRinci, pengaruh. Side Effects: hitungRinci mengisi ulang ramal_rinci.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { baris } from "@/lib/gudang/db";
import { progresBulan } from "@/lib/kalender-kerja";
import { tokoSql } from "@/lib/kas/ramal";
import { bacaKalender } from "@/lib/kpi-sales-db";
import { polaLike } from "@/lib/order-cabang";
import { milikSql, muatPeta } from "@/lib/profil-principal/peta";
import { penjualanHilang } from "@/lib/stok/db";
import { akhirBulan, geserBulan } from "./hitung";
import { ramalRinci, susunBulan, type LaluRinci, type TingkatRamal } from "./ramal";

type Mentah = { tingkat: TingkatRamal; kunci: string; nama: string; awal: number[]; akhir: number[]; total: number[]; hari: number; berjalan: number };
/** Bulan ini dan bulan depan, semua tingkat sekaligus. Yang penjualannya terlalu jarang tetap ditulis tanpa perkiraan, supaya bisa dicari dan tidak dikira hilang. */
export async function hitungRinci(hariIni: string): Promise<number> {
    const kini = hariIni.slice(0, 7), dasar = tambahHari(hariIni, -1), depan = geserBulan(kini, 1), tiga = [-3, -2, -1].map((i) => geserBulan(kini, i)), awal = `${tiga[0]}-01`;
    const [harian, ubahan, peta] = await Promise.all([baris<{ tanggal: string; nilai: number }>(sql`SELECT tanggal::text AS tanggal, sum(dpp)::float8 AS nilai FROM omzet_barang_hari WHERE tanggal BETWEEN ${awal}::date AND ${dasar}::date GROUP BY 1`), bacaKalender(awal, akhirBulan(depan)), muatPeta()]);
    const bulan = susunBulan(harian), lalu = tiga.map((b) => bulan.find((x) => x.bulan === b));
    if (lalu.some((b) => !b?.hari.length)) return 0; // Belum tiga bulan penuh: tidak ada yang ditebak.
    const p = progresBulan(dasar.startsWith(kini) ? dasar : hariIni, ubahan), lewat = dasar.startsWith(kini) ? p.lewat : 0, totalDepan = progresBulan(`${depan}-01`, ubahan).total;
    // Hari kerja tiap bulan dibagi dua pada titik yang sama dengan hari ini: bagian awal menunjukkan ramai tidaknya, bagian akhir menjadi dasar hari yang tersisa.
    const potong = lalu.map((b) => (lewat ? Math.max(1, Math.round(lewat * b!.hari.length / p.total)) : 0));
    const hari = lalu.flatMap((b, i) => b!.tanggal!.map((t, j) => ({ t, b: i, awal: j < potong[i] })));
    const rows = await baris<Mentah>(sql`WITH ${milikSql(peta)},
        h AS MATERIALIZED (SELECT * FROM jsonb_to_recordset(${JSON.stringify(hari)}::jsonb) AS x(t date, b integer, awal boolean)),
        o AS MATERIALIZED (SELECT tanggal, item_no, ${tokoSql(sql`customer_no`)} AS toko, sum(dpp) AS v FROM omzet_barang_hari WHERE tanggal BETWEEN ${awal}::date AND ${dasar}::date GROUP BY 1, 2, 3),
        j AS MATERIALIZED (SELECT DISTINCT ON (1) ${tokoSql(sql`cust_code`)} AS toko, upper(btrim(kota)) AS kota FROM jks_master WHERE is_active AND btrim(coalesce(kota, '')) <> '' ORDER BY 1, updated_at DESC),
        n AS MATERIALIZED (SELECT DISTINCT ON (1) ${tokoSql(sql`"customerNo"`)} AS toko, name FROM customer ORDER BY 1, "customerNo"),
        i AS MATERIALIZED (SELECT tanggal, item_no, sum(v) AS v FROM o GROUP BY 1, 2), c AS MATERIALIZED (SELECT tanggal, toko, sum(v) AS v FROM o GROUP BY 1, 2),
        s AS (SELECT 'barang' AS tingkat, item_no AS kunci, tanggal, v FROM i UNION ALL SELECT 'toko', toko, tanggal, v FROM c
            UNION ALL SELECT 'kota', j.kota, c.tanggal, sum(c.v) FROM c JOIN j USING (toko) GROUP BY 2, 3
            UNION ALL SELECT 'principal', m.principal, i.tanggal, sum(i.v) FROM i JOIN milik m USING (item_no) GROUP BY 2, 3
            UNION ALL SELECT 'kategori', upper(btrim(k.kategori)), i.tanggal, sum(i.v) FROM i JOIN barang_katalog k USING (item_no) WHERE btrim(coalesce(k.kategori, '')) <> '' GROUP BY 2, 3),
        b AS (SELECT s.*, h.b, h.awal, CASE to_char(s.tanggal, 'YYYY-MM') WHEN ${tiga[0]} THEN 0 WHEN ${tiga[1]} THEN 1 WHEN ${tiga[2]} THEN 2 END AS m FROM s LEFT JOIN h ON h.t = s.tanggal),
        x AS (SELECT tingkat, kunci, ${sql.join([0, 1, 2].map((q) => sql`coalesce(sum(v) FILTER (WHERE b = ${q}::int AND awal), 0)::float8 AS ${sql.raw(`a${q}`)}, coalesce(sum(v) FILTER (WHERE b = ${q}::int AND NOT awal), 0)::float8 AS ${sql.raw(`z${q}`)}, coalesce(sum(v) FILTER (WHERE m = ${q}::int), 0)::float8 AS ${sql.raw(`t${q}`)}`), sql`, `)},
            (count(*) FILTER (WHERE b IS NOT NULL AND v > 0))::int AS hari, coalesce(sum(v) FILTER (WHERE m IS NULL), 0)::float8 AS berjalan FROM b GROUP BY 1, 2)
        SELECT x.tingkat, x.kunci, coalesce(CASE x.tingkat WHEN 'barang' THEN (SELECT i2.name FROM item i2 WHERE i2.no = x.kunci LIMIT 1) WHEN 'toko' THEN n.name WHEN 'principal' THEN p.name END, x.kunci) AS nama,
            ARRAY[a0, a1, a2] AS awal, ARRAY[z0, z1, z2] AS akhir, ARRAY[t0, t1, t2] AS total, x.hari, x.berjalan
        FROM x LEFT JOIN n ON x.tingkat = 'toko' AND n.toko = x.kunci LEFT JOIN principal p ON x.tingkat = 'principal' AND p.code = x.kunci WHERE x.kunci <> ''`);
    const isi = rows.flatMap((r) => {
        const dulu = lalu.map((b, i): LaluRinci => ({ total: r.total[i], hari: b!.hari.length, awal: r.awal[i], akhir: r.akhir[i], potong: potong[i] })), rata = r.total.reduce((a, b) => a + b, 0) / 3;
        const { kini: k, depan: d } = ramalRinci(r.tingkat, dulu, { berjalan: r.berjalan, lewat, total: p.total, totalDepan }, r.hari), satu = { tingkat: r.tingkat, kunci: r.kunci, nama: r.nama, rata, hari_jual: r.hari };
        return [{ ...satu, bulan: kini, berjalan: r.berjalan, ...k }, { ...satu, bulan: depan, berjalan: 0, ...d }];
    });
    await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('ramal_rinci'))`);
        await tx.execute(sql`DELETE FROM ramal_rinci`);
        for (let i = 0; i < isi.length; i += 4000) await tx.execute(sql`INSERT INTO ramal_rinci (bulan, tingkat, kunci, nama, nilai, rendah, tinggi, berjalan, rata, hari_jual, dasar, dihitung_pada)
            SELECT x.bulan, x.tingkat, x.kunci, x.nama, x.nilai, x.rendah, x.tinggi, x.berjalan, x.rata, x.hari_jual, ${dasar}::date, now() FROM jsonb_to_recordset(${JSON.stringify(isi.slice(i, i + 4000))}::jsonb) AS x(bulan text, tingkat text, kunci text, nama text, nilai numeric, rendah numeric, tinggi numeric, berjalan numeric, rata numeric, hari_jual integer)`);
    });
    return isi.length;
}

export type BarisRamalRinci = { kunci: string; nama: string; nilai: number | null; rendah: number | null; tinggi: number | null; berjalan: number; /** Rata-rata sebulan, tiga bulan sebelumnya. */ rata: number; hariJual: number };
/** `cakupan` = bagian penjualan tiga bulan terakhir yang bisa diperkirakan pada tingkat ini. */
export async function perkiraanRinci(bulan: string, tingkat: TingkatRamal, cari: string): Promise<{ rows: BarisRamalRinci[]; semua: number; cakupan: number | null; belum: number }> {
    const syarat = sql`bulan = ${bulan} AND tingkat = ${tingkat}`, pola = polaLike(cari), [rows, [k]] = await Promise.all([
        baris<BarisRamalRinci & { semua: number }>(sql`SELECT kunci, nama, nilai::float8 AS nilai, rendah::float8 AS rendah, tinggi::float8 AS tinggi, berjalan::float8 AS berjalan, rata::float8 AS rata, hari_jual AS "hariJual", (count(*) OVER ())::int AS semua FROM ramal_rinci
            WHERE ${syarat} AND ${cari ? sql`(nama ILIKE ${pola} OR kunci ILIKE ${pola})` : sql`nilai IS NOT NULL`} ORDER BY nilai DESC NULLS LAST, rata DESC, kunci LIMIT 200`),
        baris<{ cakupan: number | null; belum: number }>(sql`SELECT (sum(rata) FILTER (WHERE nilai IS NOT NULL) / nullif(sum(rata), 0))::float8 AS cakupan, (count(*) FILTER (WHERE nilai IS NULL))::int AS belum FROM ramal_rinci WHERE ${syarat}`)]);
    return { rows: rows.map(({ kunci, nama, nilai, rendah, tinggi, berjalan, rata, hariJual }) => ({ kunci, nama, nilai, rendah, tinggi, berjalan, rata, hariJual })), semua: rows[0]?.semua ?? 0, ...k };
}

export type Pengaruh = { hariKerja: { kini: number; lalu: number }; banding: { toko: number; sales: number; potongan: number | null; tokoLalu: number; salesLalu: number; potonganLalu: number | null } | null; kosong: { barang: number; nilai: number } };
/** Yang berubah dibanding bulan lalu sampai hari kerja yang sama. Hanya hal yang tercatat; yang belum ikut dihitung disebut di layar. */
export async function pengaruh(hariIni: string): Promise<Pengaruh> {
    const kini = tambahHari(hariIni, -1).slice(0, 7), lalu = geserBulan(kini, -1), ubahan = await bacaKalender(`${lalu}-01`, akhirBulan(kini));
    const [r, hilang] = await Promise.all([baris<{ periode: string; toko: number; sales: number; potongan: number | null }>(sql`SELECT periode, (count(*) FILTER (WHERE tingkat = 'toko' AND dpp > 0))::int AS toko, (count(*) FILTER (WHERE tingkat = 'sales' AND dpp > 0 AND kunci NOT IN ('', '0')))::int AS sales,
        ((sum(bruto - dpp) FILTER (WHERE tingkat = 'total')) / nullif(sum(bruto) FILTER (WHERE tingkat = 'total'), 0))::float8 AS potongan FROM laba_angka WHERE periode IN (${kini}, ${`${lalu}~`}) AND tingkat IN ('total', 'toko', 'sales') GROUP BY 1`), penjualanHilang()]);
    const a = r.find((x) => x.periode === kini), b = r.find((x) => x.periode === `${lalu}~`), kosong = hilang.rows.filter((x) => x.kini);
    return { hariKerja: { kini: progresBulan(`${kini}-01`, ubahan).total, lalu: progresBulan(`${lalu}-01`, ubahan).total }, banding: a && b ? { toko: a.toko, sales: a.sales, potongan: a.potongan, tokoLalu: b.toko, salesLalu: b.sales, potonganLalu: b.potongan } : null, kosong: { barang: kosong.length, nilai: hilang.rows.reduce((t, x) => t + x.perkiraanRp, 0) } };
}
