/*
 * Tujuan: Angka laba dan perkiraan penjualan disiapkan di belakang layar (owner 24 Des 2026: data siap sebelum dibuka). Harga pokok tiap faktur sudah pasti dari jurnalnya; pembagiannya ke barang memakai jumlah x harga beli, jadi jumlah semua barang tetap sama dengan fakturnya
 *   tetapi angka per barang, principal, merek, dan kategori adalah perkiraan. Satu masa dihitung ulang hanya bila tanggal di dalamnya dibaca ulang.
 * Caller: ./jadwal. Uji: ./manajemen-pg.test.ts. Dependensi: ./aturan, ./ramal, lib/kas/ramal (tokoSql), lib/profil-principal/peta, lib/kpi-sales-db (kalender, target). Main Functions: susunMasa, hitungBarang, hitungAngka, hitungRamal.
 * Side Effects: tulis laba_barang, laba_hari.barang_pada, laba_angka, ramal_jual.
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { tambahHari } from "@/lib/form-kontrol/saran-stok";
import { baris } from "@/lib/gudang/db";
import { tokoSql } from "@/lib/kas/ramal";
import { progresBulan, type UbahanKalender } from "@/lib/kalender-kerja";
import { bacaKalender, kinerjaSales } from "@/lib/kpi-sales-db";
import { milikSql, muatPeta, type Peta } from "@/lib/profil-principal/peta";
import { SEJAK } from "./aturan";
import { ramalBulan, susunBulan, type BulanJual } from "./ramal";

export const geserBulan = (bulan: string, n: number) => { const [y, m] = bulan.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
export const akhirBulan = (bulan: string) => tambahHari(`${geserBulan(bulan, 1)}-01`, -1);
export type Masa = { periode: string; dari: string; sampai: string };
/** Tanggal pada hari kerja ke-`n` di bulan itu; bila bulannya lebih pendek, akhir bulannya. */
export function hariKe(bulan: string, n: number, ubahan: readonly UbahanKalender[]): string {
    const akhir = akhirBulan(bulan);
    for (let t = `${bulan}-01`; t < akhir; t = tambahHari(t, 1)) if (progresBulan(t, ubahan).lewat >= n) return t;
    return akhir;
}
/** Tiap bulan sejak September 2026 sampai `dasar`; "2026-11~" = bulan sebelumnya sampai hari kerja yang sama dengan bulan berjalan; "28" dan "28-1" = 28 hari terakhir dan 28 hari sebelumnya. */
export function susunMasa(dasar: string, ubahan: readonly UbahanKalender[] = []): Masa[] {
    const kini = dasar.slice(0, 7), awal = SEJAK.slice(0, 7), h: Masa[] = [];
    for (let b = awal; b <= kini; b = geserBulan(b, 1)) h.push({ periode: b, dari: `${b}-01`, sampai: b === kini ? dasar : akhirBulan(b) });
    const lalu = geserBulan(kini, -1);
    if (lalu >= awal) h.push({ periode: `${lalu}~`, dari: `${lalu}-01`, sampai: dasar === akhirBulan(kini) ? akhirBulan(lalu) : hariKe(lalu, progresBulan(dasar, ubahan).lewat, ubahan) });
    return [...h, { periode: "28", dari: tambahHari(dasar, -27), sampai: dasar }, { periode: "28-1", dari: tambahHari(dasar, -55), sampai: tambahHari(dasar, -28) }].filter((m) => m.dari >= SEJAK);
}

/** Bagian satu baris di kelompoknya; kelompok yang jumlahnya nol dibagi rata. */
const bagian = (x: SQL) => sql`CASE WHEN sum(${x}) OVER k <> 0 THEN ${x} / sum(${x}) OVER k ELSE 1.0 / count(*) OVER k END`;
/** Harga pokok faktur dan retur satu tanggal dibagi ke barangnya. Barang tanpa harga beli memakai nilai jualnya sebagai pembanding. */
export async function hitungBarang(tanggal: string): Promise<number> {
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('laba_barang'), hashtext(${tanggal}))`);
        // Penjualan per barang hanya disimpan enam bulan. Tanggal yang sudah dibuang tidak dibagi ulang: pembagian lamanya tetap, dan perubahan sesudahnya masuk "rincian barang belum terbaca".
        const buang = (await tx.execute(sql`SELECT NOT EXISTS (SELECT 1 FROM omzet_barang_hari WHERE tanggal = ${tanggal}::date) AND NOT EXISTS (SELECT 1 FROM omzet_hari_status WHERE tanggal = ${tanggal}::date)
            AND EXISTS (SELECT 1 FROM laba_faktur WHERE tanggal = ${tanggal}::date AND jenis = 'jual') AND EXISTS (SELECT 1 FROM laba_barang WHERE tanggal = ${tanggal}::date) AS b`)).rows[0]?.b === true;
        await tx.execute(sql`DELETE FROM laba_barang WHERE tanggal = ${tanggal}::date AND (NOT ${buang}::boolean OR item_no = '')`);
        if (buang) {
            const s = await tx.execute(sql`INSERT INTO laba_barang (tanggal, divisi, item_no, qty, bruto, dpp, pokok, retur, retur_pokok) SELECT ${tanggal}::date, divisi, '', 0, bruto, dpp, pokok, retur, retur_pokok FROM (SELECT divisi, sum(bruto) AS bruto, sum(dpp) AS dpp, sum(pokok) AS pokok, sum(retur) AS retur, sum(retur_pokok) AS retur_pokok FROM (
                SELECT divisi, CASE jenis WHEN 'jual' THEN bruto ELSE 0 END AS bruto, CASE jenis WHEN 'jual' THEN dpp ELSE 0 END AS dpp, CASE jenis WHEN 'jual' THEN pokok ELSE 0 END AS pokok, CASE jenis WHEN 'retur' THEN dpp ELSE 0 END AS retur, CASE jenis WHEN 'retur' THEN pokok ELSE 0 END AS retur_pokok FROM laba_faktur WHERE tanggal = ${tanggal}::date
                UNION ALL SELECT divisi, -bruto, -dpp, -pokok, -retur, -retur_pokok FROM laba_barang WHERE tanggal = ${tanggal}::date) x GROUP BY 1) y WHERE greatest(abs(bruto), abs(dpp), abs(pokok), abs(retur), abs(retur_pokok)) >= 0.005`);
            await tx.execute(sql`UPDATE laba_hari SET barang_pada = clock_timestamp() WHERE tanggal = ${tanggal}::date`);
            return s.rowCount ?? 0;
        }
        const r = await tx.execute(sql`WITH harga AS MATERIALIZED (SELECT DISTINCT ON (item_no) item_no, harga FROM gudang_lpb WHERE harga > 0 ORDER BY item_no, tanggal > ${tanggal}::date, abs(tanggal - ${tanggal}::date)),
            g AS (SELECT divisi, salesman_id, customer_no, sum(bruto) AS bruto, sum(dpp) AS dpp, sum(pokok) AS pokok FROM laba_faktur WHERE tanggal = ${tanggal}::date AND jenis = 'jual' GROUP BY 1, 2, 3),
            i AS (SELECT upper(btrim(o.cabang)) AS divisi, o.salesman_id, o.customer_no, o.item_no, o.qty, o.dpp, coalesce(o.bruto, o.dpp) AS bruto, coalesce(o.qty * h.harga, greatest(o.dpp, 0)) AS modal FROM omzet_barang_hari o LEFT JOIN harga h ON h.item_no = o.item_no WHERE o.tanggal = ${tanggal}::date),
            ib AS (SELECT divisi, salesman_id, customer_no, item_no, qty, ${bagian(sql`dpp`)} AS a, ${bagian(sql`bruto`)} AS b, ${bagian(sql`modal`)} AS c FROM i WINDOW k AS (PARTITION BY divisi, salesman_id, customer_no)),
            r AS (SELECT f.nomor, f.divisi, f.dpp, f.pokok, e ->> 'no' AS item_no, coalesce((e ->> 'dpp')::numeric, 0) AS nilai, coalesce((e ->> 'qty')::numeric, 0) * h.harga AS modal FROM laba_faktur f
                LEFT JOIN LATERAL (SELECT b.barang FROM sales_return s JOIN retur_barang b ON b.retur_id = s.id WHERE s.number = f.nomor ORDER BY s.id DESC LIMIT 1) b ON true
                LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(b.barang) = 'array' THEN b.barang ELSE '[]'::jsonb END) e ON true LEFT JOIN harga h ON h.item_no = e ->> 'no' WHERE f.tanggal = ${tanggal}::date AND f.jenis = 'retur'),
            rb AS (SELECT divisi, item_no, dpp, pokok, ${bagian(sql`nilai`)} AS a, ${bagian(sql`coalesce(modal, greatest(nilai, 0))`)} AS c FROM r WINDOW k AS (PARTITION BY nomor)),
            semua AS (SELECT g.divisi, coalesce(ib.item_no, '') AS item_no, coalesce(ib.qty, 0) AS qty, g.bruto * coalesce(ib.b, 1) AS bruto, g.dpp * coalesce(ib.a, 1) AS dpp, g.pokok * coalesce(ib.c, 1) AS pokok, 0 AS retur, 0 AS retur_pokok
                FROM g LEFT JOIN ib ON ib.divisi = g.divisi AND ib.salesman_id = g.salesman_id AND ib.customer_no = g.customer_no UNION ALL SELECT divisi, coalesce(item_no, ''), 0, 0, 0, 0, dpp * a, pokok * c FROM rb)
            INSERT INTO laba_barang (tanggal, divisi, item_no, qty, bruto, dpp, pokok, retur, retur_pokok)
            SELECT ${tanggal}::date, divisi, item_no, round(sum(qty), 4), round(sum(bruto), 4), round(sum(dpp), 4), round(sum(pokok), 4), round(sum(retur), 4), round(sum(retur_pokok), 4) FROM semua GROUP BY divisi, item_no`);
        await tx.execute(sql`UPDATE laba_hari SET barang_pada = clock_timestamp() WHERE tanggal = ${tanggal}::date`);
        return r.rowCount ?? 0;
    });
}

const JUAL = sql`coalesce(sum(f.bruto) FILTER (WHERE f.jenis = 'jual'), 0) AS bruto, coalesce(sum(f.dpp) FILTER (WHERE f.jenis = 'jual'), 0) AS dpp, coalesce(sum(f.pokok) FILTER (WHERE f.jenis = 'jual'), 0) AS pokok, coalesce(sum(f.dpp) FILTER (WHERE f.jenis = 'retur'), 0) AS retur, coalesce(sum(f.pokok) FILTER (WHERE f.jenis = 'retur'), 0) AS retur_pokok, 0::numeric AS qty, (count(*) FILTER (WHERE f.jenis = 'jual'))::int AS faktur`;
const BARANG = sql`sum(b.bruto) AS bruto, sum(b.dpp) AS dpp, sum(b.pokok) AS pokok, sum(b.retur) AS retur, sum(b.retur_pokok) AS retur_pokok`;
/** Kode principal satu barang: '' = barangnya belum dikenali, '-' = barangnya sendiri belum terbaca. */
export const PEMILIK = sql`coalesce(m.principal, CASE WHEN b.item_no = '' THEN '-' ELSE '' END)`;
/** Satu masa, semua tingkat. */
export function masaSql(peta: Pick<Peta, "pemasok">, m: Masa): SQL {
    return sql`WITH ${milikSql(peta)},
        f AS MATERIALIZED (SELECT x.*, ${tokoSql(sql`x.customer_no`)} AS toko FROM laba_faktur x WHERE x.tanggal BETWEEN ${m.dari}::date AND ${m.sampai}::date),
        j AS MATERIALIZED (SELECT DISTINCT ON (1) ${tokoSql(sql`cust_code`)} AS toko, upper(btrim(kota)) AS kota FROM jks_master WHERE is_active AND btrim(coalesce(kota, '')) <> '' ORDER BY 1, updated_at DESC),
        n AS MATERIALIZED (SELECT DISTINCT ON (1) ${tokoSql(sql`"customerNo"`)} AS toko, name FROM customer ORDER BY 1, "customerNo"),
        b AS MATERIALIZED (SELECT item_no, sum(qty) AS qty, ${sql`sum(bruto) AS bruto, sum(dpp) AS dpp, sum(pokok) AS pokok, sum(retur) AS retur, sum(retur_pokok) AS retur_pokok`} FROM laba_barang WHERE tanggal BETWEEN ${m.dari}::date AND ${m.sampai}::date GROUP BY 1)
        SELECT 'total' AS tingkat, '' AS kunci, '' AS nama, ${JUAL} FROM f HAVING count(*) > 0
        UNION ALL SELECT 'divisi', f.divisi, f.divisi, ${JUAL} FROM f GROUP BY f.divisi
        UNION ALL SELECT 'toko', f.toko, coalesce(max(n.name), f.toko), ${JUAL} FROM f LEFT JOIN n ON n.toko = f.toko GROUP BY f.toko
        UNION ALL SELECT 'sales', f.salesman_id::text, coalesce(max(nullif(e.name, '')), 'Tanpa Sales'), ${JUAL} FROM f LEFT JOIN accurate_employee e ON e.id = f.salesman_id GROUP BY f.salesman_id
        UNION ALL SELECT 'kota', coalesce(j.kota, ''), coalesce(max(j.kota), 'Belum ada di JKS'), ${JUAL} FROM f LEFT JOIN j ON j.toko = f.toko GROUP BY coalesce(j.kota, '')
        UNION ALL SELECT 'barang', b.item_no, CASE WHEN b.item_no = '' THEN 'Rincian barang belum terbaca' ELSE coalesce(max(i.name), b.item_no) END, ${BARANG}, sum(b.qty), 0 FROM b LEFT JOIN item i ON i.no = b.item_no GROUP BY b.item_no
        UNION ALL SELECT 'principal', ${PEMILIK}, coalesce(max(p.name), CASE WHEN bool_and(b.item_no = '') THEN 'Rincian barang belum terbaca' ELSE 'Principal belum dikenali' END), ${BARANG}, 0, 0 FROM b LEFT JOIN milik m ON m.item_no = b.item_no LEFT JOIN principal p ON p.code = m.principal GROUP BY ${PEMILIK}
        UNION ALL SELECT x.tingkat, x.isi, x.isi, ${BARANG}, 0, 0 FROM b JOIN barang_katalog k ON k.item_no = b.item_no CROSS JOIN LATERAL (VALUES ('kategori', upper(btrim(k.kategori))), ('merek', upper(btrim(k.merek)))) x(tingkat, isi) WHERE x.isi <> '' GROUP BY 1, 2`;
}
/** Hitung masa yang belum ada, berubah batasnya, atau berisi tanggal yang dibaca ulang sesudah hitungan terakhir. */
export async function hitungAngka(dasar: string): Promise<string[]> {
    const ubahan = await bacaKalender(`${geserBulan(dasar.slice(0, 7), -1)}-01`, akhirBulan(dasar.slice(0, 7))), masa = susunMasa(dasar, ubahan);
    const [ada, baca] = await Promise.all([baris<{ periode: string; dari: string; sampai: string; pada: string }>(sql`SELECT periode, dari::text AS dari, sampai::text AS sampai, dihitung_pada AS pada FROM laba_angka WHERE tingkat = 'total'`), baris<{ t: string; pada: string }>(sql`SELECT tanggal::text AS t, greatest(dibaca_pada, barang_pada) AS pada FROM laba_hari`)]);
    const perlu = masa.filter((m) => { const a = ada.find((x) => x.periode === m.periode); return baca.some((b) => b.t >= m.dari && b.t <= m.sampai && (!a || a.dari !== m.dari || a.sampai !== m.sampai || new Date(b.pada) >= new Date(a.pada))); }), peta = perlu.length ? await muatPeta() : null;
    await db.execute(sql`DELETE FROM laba_angka WHERE periode <> ALL(${`{${masa.map((m) => JSON.stringify(m.periode)).join(",")}}`}::text[])`);
    for (const m of perlu) await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('laba_angka'), hashtext(${m.periode}))`);
        await tx.execute(sql`DELETE FROM laba_angka WHERE periode = ${m.periode}`);
        await tx.execute(sql`INSERT INTO laba_angka (periode, tingkat, kunci, nama, bruto, dpp, pokok, retur, retur_pokok, qty, faktur, dari, sampai, dihitung_pada) SELECT ${m.periode}, x.tingkat, x.kunci, x.nama, x.bruto, x.dpp, x.pokok, x.retur, x.retur_pokok, x.qty, x.faktur, ${m.dari}::date, ${m.sampai}::date, now() FROM (${masaSql(peta!, m)}) x`);
    });
    return perlu.map((m) => m.periode);
}

/** Pada hari kerja inilah ketepatannya dinilai sesudah bulannya selesai. */
export const TITIK = [0, 6, 10, 15, 20] as const;
/** Perkiraan bulan ini dan bulan depan, seluruh perusahaan dan tiap divisi. Bulan yang sudah selesai diisi sekali memakai data yang sudah ada pada tanggalnya, supaya ketepatannya langsung bisa dinilai. */
export async function hitungRamal(hariIni: string): Promise<number> {
    const kini = hariIni.slice(0, 7), dasar = tambahHari(hariIni, -1), depan = geserBulan(kini, 1), awal = geserBulan(kini, -6);
    const [harian, ubahan, target, ada] = await Promise.all([
        baris<{ tanggal: string; divisi: string; nilai: number }>(sql`SELECT tanggal::text AS tanggal, upper(btrim(cabang)) AS divisi, sum(dpp)::float8 AS nilai FROM omzet_barang_hari WHERE tanggal BETWEEN ${`${awal}-01`}::date AND ${dasar}::date GROUP BY 1, 2`),
        bacaKalender(`${awal}-01`, akhirBulan(depan)), kinerjaSales(null, hariIni, true),
        baris<{ bulan: string }>(sql`SELECT DISTINCT bulan FROM ramal_jual WHERE divisi = '' AND dasar < ${`${kini}-01`}::date AND bulan < ${kini}`)]);
    if (!harian.length) return 0;
    const per = new Map<string, Map<string, number>>([["", new Map()]]), sasaran = new Map<string, number>();
    for (const h of harian) for (const d of ["", h.divisi]) { const m = per.get(d) ?? new Map<string, number>(); m.set(h.tanggal, (m.get(h.tanggal) ?? 0) + h.nilai); per.set(d, m); }
    for (const r of target.baris) if (r.target.value) for (const d of ["", r.principle.trim().toUpperCase()]) sasaran.set(d, (sasaran.get(d) ?? 0) + r.target.value);
    const isi: Record<string, unknown>[] = [], lama = Array.from({ length: 6 }, (_, i) => geserBulan(awal, i)).filter((b) => !ada.some((x) => x.bulan === b));
    for (const [divisi, m] of per) {
        const urut = [...m].map(([tanggal, nilai]) => ({ tanggal, nilai })), bulan = new Map(susunBulan(urut).map((b) => [b.bulan, b])), tingkat = divisi ? "divisi" as const : "perusahaan" as const;
        const sampai = (b: string, t: string) => urut.reduce((n, h) => n + (h.tanggal.startsWith(b) && h.tanggal <= t ? h.nilai : 0), 0), tiga = (b: string) => [-3, -2, -1].map((i) => bulan.get(geserBulan(b, i))).filter((x): x is BulanJual => Boolean(x));
        const taruh = (b: string, t: string, hari: number, total: number, lalu: BulanJual[], jauh = false) => { const r = ramalBulan(lalu, sampai(b, t), hari, total, tingkat, jauh); if (r) isi.push({ bulan: b, divisi, dasar: t, ...r, target: b === kini && t === dasar ? sasaran.get(divisi) ?? null : null }); return r; };
        const p = progresBulan(dasar.startsWith(kini) ? dasar : hariIni, ubahan), lewat = dasar.startsWith(kini) ? p.lewat : 0, r = taruh(kini, dasar, lewat, p.total, tiga(kini));
        // Bulan depan ikut memakai perkiraan bulan ini sebagai bulan terakhirnya; pada uji hasilnya sedikit lebih tepat daripada tiga bulan penuh sebelumnya.
        if (r) taruh(depan, dasar, 0, progresBulan(`${depan}-01`, ubahan).total, [...tiga(kini).slice(-2), { bulan: kini, hari: Array(p.total).fill(r.nilai / p.total), total: r.nilai }], true);
        for (const b of lama) { const total = progresBulan(akhirBulan(b), ubahan).total; for (const k of TITIK) if (k < total) taruh(b, k ? hariKe(b, k, ubahan) : tambahHari(`${b}-01`, -1), k, total, tiga(b)); }
    }
    if (!isi.length) return 0;
    await db.execute(sql`INSERT INTO ramal_jual (bulan, divisi, dasar, nilai, rendah, tinggi, sederhana, target, berjalan, hari, sisa, dihitung_pada)
        SELECT x.*, now() FROM jsonb_to_recordset(${JSON.stringify(isi)}::jsonb) AS x(bulan text, divisi text, dasar date, nilai numeric, rendah numeric, tinggi numeric, sederhana numeric, target numeric, berjalan numeric, hari integer, sisa integer)
        ON CONFLICT (bulan, divisi, dasar) DO UPDATE SET nilai = excluded.nilai, rendah = excluded.rendah, tinggi = excluded.tinggi, sederhana = excluded.sederhana, target = excluded.target, berjalan = excluded.berjalan, hari = excluded.hari, sisa = excluded.sisa, dihitung_pada = excluded.dihitung_pada`);
    return isi.length;
}
