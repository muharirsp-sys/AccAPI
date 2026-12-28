/*
 * Tujuan: Ringkasan omzet per tanggal × principal × salesman × pelanggan × barang dari cache faktur Accurate (owner 22 Des 2026). Dasar Item Super
 *   6 bulan, diagnosis penjualan, peluang antarprincipal, dan rekonsiliasi KPI — supaya raw_data 140 ribu faktur tidak dibongkar ulang tiap kali.
 * Caller: lib/form-kontrol/item-super-db.ts, lib/kpi/db.ts (kelengkapan, hariTeks), lib/retur/sisa-db.ts (jumlahBaris).
 * Dependensi: lib/db, db/schema (sales_invoice, omzet_barang_hari, omzet_hari_status, program_toko).
 * Main Functions: jendelaBulan (murni), jumlahBaris, tanggalBasi, hitungHari, kelengkapan, awalSimpan, buangLama.
 * Side Effects: DELETE + INSERT omzet_barang_hari dan UPSERT omzet_hari_status, satu transaksi per tanggal; buangLama juga menghapus retur_barang yang returnya sudah tidak ada. Tidak memanggil Accurate.
 * ponytail: satu hari ±7 detik di Postgres produksi (membongkar raw_data); pengisian awal 6 bulan ±20 menit, sesudahnya hanya hari yang berubah.
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { SIMPAN_HARI } from "@/lib/program-toko/aturan";

/** Item Super memakai sekian bulan kalender PENUH sebelum bulan berjalan. */
export const BULAN_ITEM_SUPER = 6;

const isoBulan = (y: number, m0: number, d: number) => new Date(Date.UTC(y, m0, d)).toISOString().slice(0, 10);
const NAMA_BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

/** `hariIni` YYYY-MM-DD WITA -> n bulan penuh terakhir: 22 Des 2026 = 1 Jun s/d 30 Nov 2026 ("Jun s/d Nov 2026"). */
export function jendelaBulan(hariIni: string, n = BULAN_ITEM_SUPER): { dari: string; sampai: string; periode: string } {
    const [y, m] = hariIni.split("-").map(Number);
    const dari = isoBulan(y, m - 1 - n, 1), sampai = isoBulan(y, m - 1, 0);
    const teks = (iso: string, tahun: boolean) => `${NAMA_BULAN[Number(iso.slice(5, 7)) - 1]}${tahun ? ` ${iso.slice(0, 4)}` : ""}`;
    return { dari, sampai, periode: `${teks(dari, dari.slice(0, 4) !== sampai.slice(0, 4))} s/d ${teks(sampai, true)}` };
}

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** Semua tanggal rentang dalam bentuk teks sales_invoice.trans_date (dd/MM/yyyy) — indeks idx_sales_invoice_trans_date terpakai. */
export const hariTeks = (dari: string, sampai: string) => sql`(SELECT array_agg(to_char(d, 'DD/MM/YYYY')) FROM generate_series(${dari}::date, ${sampai}::date, interval '1 day') d)::text[]`;

/**
 * Sidik isi faktur satu tanggal dari kolom ringkas (raw_data tidak dibuka). BUKAN synced_at: sync rutin menyentuh ulang faktur berbulan-bulan lalu
 * tiap hari tanpa mengubahnya. Awalan 'b1' = ringkasan berisi kolom bruto (0061); tanggal yang dihitung sebelumnya jadi basi dan diisi ulang malam itu. ponytail: barang bertukar dengan DPP faktur persis sama tidak terlihat; tidak berarti untuk omzet 6 bulan.
 */
const SIDIK = sql`concat_ws('|', 'b1', count(*), count(cabang_faktur), coalesce(sum(round(dpp::numeric)), 0), coalesce(sum(salesman_id), 0))`;

/** Tanggal berfaktur yang belum dihitung atau isinya berubah sejak dihitung. Terbaru dulu. */
export async function tanggalBasi(dari: string, sampai: string): Promise<string[]> {
    const r = await db.execute(sql`
        WITH f AS (
            SELECT trans_date, ${SIDIK} AS sidik FROM sales_invoice
            WHERE trans_date = ANY(${hariTeks(dari, sampai)}) AND number LIKE 'INV%' GROUP BY trans_date
        ), g AS (SELECT to_date(trans_date, 'DD/MM/YYYY') AS tanggal, sidik FROM f)
        SELECT to_char(coalesce(g.tanggal, s.tanggal), 'YYYY-MM-DD') AS tanggal
        FROM g FULL JOIN (SELECT * FROM omzet_hari_status WHERE tanggal BETWEEN ${dari}::date AND ${sampai}::date) s ON s.tanggal = g.tanggal
        WHERE s.tanggal IS NULL OR (g.tanggal IS NULL AND s.faktur > 0) OR g.sidik <> s.sidik
        ORDER BY 1 DESC`);
    return (r.rows as { tanggal: string }[]).map((x) => x.tanggal);
}

/** Jumlah satu baris `detailItem` dalam satuan terkecil; baris berharga nol = bonus = 0, sama dengan barangRetur (lib/sync). */
export const jumlahBaris = (x: SQL) => sql`CASE WHEN coalesce((${x} ->> 'unitPrice')::numeric, 0) = 0 THEN 0
    ELSE coalesce(nullif((${x} ->> 'quantityDefault')::numeric, 0), (${x} ->> 'quantity')::numeric * coalesce(nullif((${x} ->> 'unitRatio')::numeric, 0), 1), 0) END`;

/** Hitung ulang satu tanggal. Sidik dibaca SEBELUM rincian, jadi faktur yang masuk selagi menghitung membuat tanggal ini basi lagi. */
export async function hitungHari(tanggal: string): Promise<{ faktur: number; tanpaRincian: number; baris: number }> {
    return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('omzet_barang_hari'), hashtext(${tanggal}))`);
        const s = await tx.execute(sql`
            INSERT INTO omzet_hari_status (tanggal, faktur, tanpa_rincian, sidik, dihitung_pada)
            SELECT ${tanggal}::date, count(*)::int, (count(*) FILTER (WHERE cabang_faktur IS NULL))::int, ${SIDIK}, now() FROM sales_invoice
            WHERE trans_date = ${dmy(tanggal)} AND number LIKE 'INV%'
            ON CONFLICT (tanggal) DO UPDATE SET faktur = excluded.faktur, tanpa_rincian = excluded.tanpa_rincian, sidik = excluded.sidik,
                dihitung_pada = excluded.dihitung_pada
            RETURNING faktur, tanpa_rincian`);
        await tx.execute(sql`DELETE FROM omzet_barang_hari WHERE tanggal = ${tanggal}::date`);
        // cabang_faktur terisi => raw_data pasti JSON ber-rincian (lib/supervisor-review/ringkas-faktur.ts); MATERIALIZED = JSON diurai sekali per faktur.
        const isi = await tx.execute(sql`
            WITH w AS MATERIALIZED (
                SELECT s.id, btrim(s.customer_no) AS customer_no, btrim(s.cabang_faktur) AS cabang, (s.raw_data #>> '{}')::jsonb AS j
                FROM sales_invoice s WHERE s.trans_date = ${dmy(tanggal)} AND s.number LIKE 'INV%' AND btrim(s.cabang_faktur) <> '' AND btrim(s.customer_no) <> ''
            ), d AS (
                SELECT w.id, w.cabang, w.customer_no,
                    CASE WHEN (w.j ->> 'masterSalesmanId') ~ '^[0-9]{1,15}$' THEN (w.j ->> 'masterSalesmanId')::bigint ELSE 0 END AS salesman_id,
                    btrim(coalesce(x -> 'item' ->> 'no', x ->> 'itemNo')) AS item_no,
                    coalesce((x ->> 'dppAmount')::numeric, 0) AS dpp,
                    coalesce((x ->> 'grossAmount')::numeric, (x ->> 'unitPrice')::numeric * (x ->> 'quantity')::numeric, 0) AS bruto,
                    ${jumlahBaris(sql`x`)} AS qty
                FROM w CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(w.j -> 'detailItem') = 'array' THEN w.j -> 'detailItem' ELSE '[]'::jsonb END) x
            )
            INSERT INTO omzet_barang_hari (tanggal, cabang, salesman_id, customer_no, item_no, dpp, qty, faktur, bruto)
            SELECT ${tanggal}::date, cabang, salesman_id, customer_no, item_no, round(sum(dpp), 2), sum(qty), count(DISTINCT id), round(sum(bruto), 2)
            FROM d WHERE item_no <> '' GROUP BY cabang, salesman_id, customer_no, item_no HAVING sum(dpp) <> 0 OR sum(qty) <> 0`);
        const r = s.rows[0] as { faktur: number; tanpa_rincian: number };
        return { faktur: r.faktur, tanpaRincian: r.tanpa_rincian, baris: isi.rowCount ?? 0 };
    });
}

/** Kelengkapan rentang: jumlah faktur terhitung, faktur tanpa rincian, dan tanggal yang belum / perlu dihitung ulang. */
export async function kelengkapan(dari: string, sampai: string): Promise<{ faktur: number; tanpaRincian: number; belum: number }> {
    const [basi, r] = await Promise.all([tanggalBasi(dari, sampai), db.execute(sql`SELECT coalesce(sum(faktur), 0)::int AS faktur, coalesce(sum(tanpa_rincian), 0)::int AS tanpa
        FROM omzet_hari_status WHERE tanggal BETWEEN ${dari}::date AND ${sampai}::date`)]);
    const x = r.rows[0] as { faktur: number; tanpa: number };
    return { faktur: x.faktur, tanpaRincian: x.tanpa, belum: basi.length };
}

/** Awal ringkasan yang disimpan: `dari` (jendela item super), atau lebih awal bila ada program toko yang dinilai dari faktur dan datanya masih disimpan. */
export async function awalSimpan(dari: string, hariIni: string): Promise<string> {
    const r = await db.execute(sql`SELECT to_char(least(${dari}::date, min(dari)), 'YYYY-MM-DD') AS t FROM program_toko WHERE jenis IN ('pembelian', 'listing') AND sampai >= ${hariIni}::date - ${SIMPAN_HARI}::int`);
    return (r.rows[0] as { t: string }).t;
}

/** Buang ringkasan yang lebih tua dari `sebelum` (sumbernya, sales_invoice, tetap ada), beserta barang retur pada masa itu dan retur yang sudah tidak ada: aturannya sama (owner 25 Des 2026). */
export async function buangLama(sebelum: string) {
    await db.execute(sql`DELETE FROM omzet_barang_hari WHERE tanggal < ${sebelum}::date`);
    await db.execute(sql`DELETE FROM omzet_hari_status WHERE tanggal < ${sebelum}::date`);
    // Barang retur disimpan selama returnya ada: sisa yang boleh diretur toko dihitung dari seluruh riwayatnya (lib/retur/sisa-db, owner 26 Des 2026).
    await db.execute(sql`DELETE FROM retur_barang b WHERE NOT EXISTS (SELECT 1 FROM sales_return r WHERE r.id = b.retur_id)`);
}
