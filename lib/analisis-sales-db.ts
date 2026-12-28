/*
 * Tujuan: Bacaan analisis Sales (P1.4; owner Q72–Q76, Q1163, Q1169): ringkasan empat kelompok ukuran per SPV dan per principal, uraian perubahan omzet terhadap hari kerja
 *   yang sama bulan lalu, hasil program promo, dan tinjauan frekuensi kunjungan sesudah satu putaran JKS.
 * Caller: app/api/form-kontrol/analisis/route.ts, lib/form-kontrol/item-super-db.ts (catatFrekuensiDiterapkan, jadwal malam). Dependensi: lib/db, ./analisis-sales, ./kpi-sales(-db),
 *   ./kpi/nilai (tanggalSetara), ./kalender-kerja, ./retur-divisi, form-kontrol/{db,omzet-barang,peluang-db,saran-stok}.
 * Main Functions: ringkasTim, uraiOmzet, hasilPromo, tinjauanFrekuensi, putuskanTinjauan, catatFrekuensiDiterapkan.
 * Side Effects: UPDATE usulan_frekuensi (tanggal diterapkan dan putusan tinjauan). Selain itu hanya SELECT dari cache. Tidak memanggil Accurate.
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { nilaiFrekuensi, nilaiPromo, proyeksi, PUTARAN_HARI, type AngkaFrekuensi, type AngkaPromo, type PerubahanOmzet, type Proyeksi, type SebabOmzet } from "./analisis-sales";
import { jumlahKunjungan, statusLaju, type Kunjungan, type Status } from "./kpi-sales";
import { bacaKalender, type BarisKinerja, type Kinerja } from "./kpi-sales-db";
import { tanggalSetara } from "./kpi/nilai";
import { tambahHari } from "./form-kontrol/saran-stok";
import { hariTeks } from "./form-kontrol/omzet-barang";
import { kodeDasar, kunciPrincipal } from "./form-kontrol/peluang-db";
import { pelangganCabang } from "./form-kontrol/db";
import { divisiRetur } from "./retur-divisi";
import type { GalatOrder } from "./order-cabang";

const daftar = (x: readonly string[]) => sql`${sql.param([...x])}::text[]`;
const rapi = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();
const awalBulan = (t: string) => `${t.slice(0, 8)}01`;
const bulanLalu = (t: string) => awalBulan(tambahHari(awalBulan(t), -1));

// ── Ringkasan tim (Q72, Q1163) ───────────────────────────────────────────────
export type JenisKelompok = "spv" | "principal" | "semua";
export type KelompokTim = {
    jenis: JenisKelompok; kunci: string; sales: number;
    penjualan: { value: number; target: number | null; /** Sales tanpa target: Value-nya tampil, tetapi tidak ikut laju. */ tanpaTarget: number; laju: number | null; status: Status; proyeksi: Proyeksi | null };
    distribusi: { ao: number; ec: number; jks: number; jksBelum: number };
    /** null = belum ada Sales yang check-in bulan ini. */
    aktivitas: { kunjungan: Kunjungan; salesCheckin: number } | null;
    /** `sepuluh` = bagian 10 toko terbesar (0–1). Retur dan faktur termasuk PPN. */
    kualitas: { retur: number; faktur: number; sepuluh: number | null; sisaNota: number; lewatTempo: number } };
export type RingkasTim = { sampai: string; kelompok: KelompokTim[] };

/** Kunci kelompok satu Sales. SPV kosong tetap satu kelompok supaya jumlahnya utuh. */
export const kunciKelompok = (b: Pick<BarisKinerja, "spvName" | "principle">, jenis: JenisKelompok) => (jenis === "spv" ? b.spvName ?? "" : jenis === "principal" ? b.principle : "");
/** Sales yang masuk hitungan beserta kelompoknya; `g` memecah satu baris ke SPV, principal, dan semua sekaligus. */
const PETA = (b: readonly BarisKinerja[]) => sql`m AS MATERIALIZED (SELECT e.id, x.kode, x.spv, x.prin FROM unnest(${daftar(b.map((x) => x.salesCode))}, ${daftar(b.map((x) => x.spvName ?? ""))}, ${daftar(b.map((x) => x.principle))}) AS x(kode, spv, prin)
    JOIN accurate_employee e ON e.number = x.kode)`;
const G = sql`CROSS JOIN LATERAL (VALUES ('spv', m.spv), ('principal', m.prin), ('semua', '')) AS g(j, k)`;

export async function ringkasTim(k: Kinerja, hariIni: string): Promise<RingkasTim> {
    const b = [...k.baris, ...k.diam], dari = awalBulan(hariIni);
    if (b.length === 0) return { sampai: k.sampai, kelompok: [] };
    const [omzet, besar, jks, nota, retur, faktur] = await Promise.all([
        // AO = toko berbeda di kelompok itu, bukan jumlah AO tiap Sales: toko yang dilayani dua Sales tidak dihitung dua kali.
        db.execute(sql`WITH ${PETA(b)}, o AS MATERIALIZED (SELECT DISTINCT m.id, m.kode, m.spv, m.prin, o.customer_no AS no, o.tanggal AS t FROM omzet_barang_hari o JOIN m ON m.id = o.salesman_id WHERE o.dpp > 0 AND o.tanggal BETWEEN ${dari}::date AND ${hariIni}::date)
            SELECT g.j, g.k, count(DISTINCT m.no)::int AS ao, count(DISTINCT (m.no, m.t))::int AS ec FROM o m ${G} GROUP BY 1, 2`),
        db.execute(sql`WITH ${PETA(b)}, o AS MATERIALIZED (SELECT m.spv, m.prin, o.customer_no AS no, sum(o.dpp) AS v FROM omzet_barang_hari o JOIN m ON m.id = o.salesman_id WHERE o.tanggal BETWEEN ${dari}::date AND ${hariIni}::date GROUP BY 1, 2, 3),
                t AS (SELECT g.j, g.k, m.no, sum(m.v) AS v, row_number() OVER (PARTITION BY g.j, g.k ORDER BY sum(m.v) DESC) AS n FROM o m ${G} GROUP BY 1, 2, 3 HAVING sum(m.v) > 0)
            SELECT j, k, (sum(v) FILTER (WHERE n <= 10) / nullif(sum(v), 0))::float8 AS bagian FROM t GROUP BY 1, 2`),
        // Toko JKS dianggap sudah membeli bila principal itu difakturkan bulan ini oleh Sales mana pun.
        db.execute(sql`WITH ${PETA(b)}, f AS MATERIALIZED (SELECT DISTINCT k.toko, o.customer_no AS no, ${kunciPrincipal(sql`o.cabang`)} AS p FROM omzet_barang_hari o CROSS JOIN LATERAL (SELECT DISTINCT unnest(ARRAY[o.customer_no, ${kodeDasar(sql`o.customer_no`)}]) AS toko) k
                WHERE o.dpp > 0 AND o.tanggal BETWEEN ${dari}::date AND ${hariIni}::date),
                j AS MATERIALIZED (SELECT DISTINCT m.spv, m.prin, j.cust_code AS toko, ${kunciPrincipal(sql`j.principle`)} AS p FROM jks_master j JOIN m ON m.kode = j.sales_code WHERE j.is_active),
                -- Dua LEFT JOIN, bukan EXISTS ber-OR: yang itu berjalan baris demi baris (29 detik untuk 24.700 toko JKS).
                s AS MATERIALIZED (SELECT j.*, (a.toko IS NOT NULL OR b.no IS NOT NULL) AS beli FROM j LEFT JOIN (SELECT DISTINCT toko, p FROM f) a ON a.toko = j.toko AND a.p = j.p LEFT JOIN (SELECT DISTINCT no FROM f) b ON b.no = j.toko)
            SELECT g.j, g.k, count(DISTINCT (m.toko, m.p))::int AS jks, count(DISTINCT (m.toko, m.p)) FILTER (WHERE NOT m.beli)::int AS belum FROM s m ${G} GROUP BY 1, 2`),
        db.execute(sql`WITH ${PETA(b)}, n AS MATERIALIZED (SELECT m.spv, m.prin, sum(s.outstanding) AS sisa, sum(s.outstanding) FILTER (WHERE s.due_date ~ '^\\d{2}/\\d{2}/\\d{4}$' AND to_date(s.due_date, 'DD/MM/YYYY') < ${hariIni}::date) AS lewat
                FROM sales_invoice s JOIN m ON m.id = s.salesman_id WHERE s.outstanding > 0.5 AND s.number LIKE 'INV%' GROUP BY 1, 2)
            SELECT g.j, g.k, sum(m.sisa)::float8 AS sisa, coalesce(sum(m.lewat), 0)::float8 AS lewat FROM n m ${G} GROUP BY 1, 2`),
        // Sama dengan bukti per Sales: retur toko yang difakturkan kelompok itu bulan ini, di divisi yang sama. Retur bonus (RSJ) tidak dihitung.
        db.execute(sql`WITH ${PETA(b)}, r AS MATERIALIZED (SELECT r.customer_no AS no, ${divisiRetur(sql`r.number`)} AS p, sum(r.total_amount) AS v FROM sales_return r WHERE r.number NOT LIKE 'RSJ%' AND r.trans_date = ANY(${hariTeks(dari, hariIni)}) GROUP BY 1, 2),
                o AS MATERIALIZED (SELECT DISTINCT m.spv, m.prin, o.customer_no AS no, ${kunciPrincipal(sql`o.cabang`)} AS p FROM omzet_barang_hari o JOIN m ON m.id = o.salesman_id WHERE o.tanggal BETWEEN ${dari}::date AND ${hariIni}::date),
                x AS (SELECT DISTINCT g.j, g.k, m.no, m.p FROM o m ${G})
            SELECT x.j, x.k, sum(r.v)::float8 AS retur FROM x JOIN r ON r.no = x.no AND r.p = x.p GROUP BY 1, 2`),
        db.execute(sql`WITH ${PETA(b)}, f AS MATERIALIZED (SELECT m.spv, m.prin, sum(s.total_amount) AS v FROM sales_invoice s JOIN m ON m.id = s.salesman_id WHERE s.number LIKE 'INV%' AND s.trans_date = ANY(${hariTeks(dari, hariIni)}) GROUP BY 1, 2)
            SELECT g.j, g.k, sum(m.v)::float8 AS faktur FROM f m ${G} GROUP BY 1, 2`),
    ]);
    const peta = (r: { rows: unknown[] }) => new Map((r.rows as ({ j: string; k: string } & Record<string, number>)[]).map((x) => [`${x.j}|${x.k}`, x]));
    const O = peta(omzet), B = peta(besar), J = peta(jks), N = peta(nota), R = peta(retur), F = peta(faktur);
    const kelompok = (["semua", "spv", "principal"] as const).flatMap((jenis) => [...new Set(b.map((x) => kunciKelompok(x, jenis)))].map((kunci): KelompokTim => {
        // Nota, retur, dan toko JKS dihitung dari semua Sales; yang bulan ini kosong tidak dihitung sebagai orang.
        const isi = k.baris.filter((x) => kunciKelompok(x, jenis) === kunci), id = `${jenis}|${kunci}`, jumlah = (f: (x: BarisKinerja) => number) => isi.reduce((n, x) => n + f(x), 0);
        // Tiap Sales memakai kalender principalnya sendiri, jadi laju dan perkiraan dijumlah dari Sales, bukan dihitung dari satu hari kerja rata-rata.
        const bertarget = isi.filter((x) => x.target.value !== null && x.hari.lewat > 0), seharusnya = bertarget.reduce((n, x) => n + x.target.value! * (x.hari.lewat / x.hari.total), 0);
        const laju = seharusnya > 0 ? Math.round((bertarget.reduce((n, x) => n + x.nyataTuntas.value, 0) / seharusnya) * 1000) / 10 : null, target = bertarget.length ? bertarget.reduce((n, x) => n + x.target.value!, 0) : null;
        const value = jumlah((x) => x.nyata.value), akhir = jumlah((x) => (x.hari.lewat > 0 ? (x.nyataTuntas.value / x.hari.lewat) * x.hari.total : 0)), datang = isi.flatMap((x) => (x.kunjungan ? [x.kunjungan] : []));
        const tersempit = isi.reduce((h, x) => (x.hari.total > 0 && (h.total === 0 || x.hari.lewat / x.hari.total < h.lewat / h.total) ? x.hari : h), { lewat: 0, total: 0 });
        return { jenis, kunci, sales: isi.length,
            penjualan: { value, target, tanpaTarget: isi.length - bertarget.length, laju, status: statusLaju(laju), proyeksi: proyeksi(jumlah((x) => x.nyataTuntas.value), bertarget.length === isi.length ? target : null, tersempit, "tim", akhir, value) },
            distribusi: { ao: O.get(id)?.ao ?? 0, ec: O.get(id)?.ec ?? 0, jks: J.get(id)?.jks ?? 0, jksBelum: J.get(id)?.belum ?? 0 },
            aktivitas: datang.length ? { salesCheckin: datang.length, kunjungan: datang.reduce((a, z) => ({ ...a, terjadwal: a.terjadwal + z.terjadwal, terlaksana: a.terlaksana + z.terlaksana, luarJadwal: a.luarJadwal + z.luarJadwal, cekOutlet: a.cekOutlet + z.cekOutlet,
                menghasilkanOrder: a.menghasilkanOrder + z.menghasilkanOrder, ditemukan: a.ditemukan + z.ditemukan, difakturkan: a.difakturkan + z.difakturkan, tanpaKunjungan: a.tanpaKunjungan + z.tanpaKunjungan, perkiraan: a.perkiraan || z.perkiraan,
                digantikan: { terjadwal: a.digantikan.terjadwal + z.digantikan.terjadwal, terlaksana: a.digantikan.terlaksana + z.digantikan.terlaksana } }), jumlahKunjungan([])) } : null,
            kualitas: { retur: R.get(id)?.retur ?? 0, faktur: F.get(id)?.faktur ?? 0, sepuluh: B.get(id)?.bagian ?? null, sisaNota: N.get(id)?.sisa ?? 0, lewatTempo: N.get(id)?.lewat ?? 0 } };
    }).filter((x) => x.sales > 0 || x.kualitas.sisaNota > 0 || x.distribusi.jks > 0).sort((a, z) => (a.penjualan.laju ?? Infinity) - (z.penjualan.laju ?? Infinity) || z.penjualan.value - a.penjualan.value));
    return { sampai: k.sampai, kelompok };
}

// ── Penyebab omzet berubah (Q73) ─────────────────────────────────────────────
const TERATAS = 5;
/**
 * Omzet bulan ini dibanding hari kerja yang sama bulan lalu, untuk Sales yang diberikan; untuk tim, sertakan `diam` supaya omzet Sales yang sudah keluar tetap menjadi pembanding. Delapan sebabnya selalu berjumlah tepat sama dengan selisihnya:
 * toko dulu (mulai, berhenti, pindah Sales), lalu barang di toko yang membeli di kedua bulan, lalu jumlah dan harga untuk barang yang dibeli di kedua bulan.
 */
export async function uraiOmzet(baris: readonly BarisKinerja[], sampai: string): Promise<PerubahanOmzet | null> {
    const dari = awalBulan(sampai), dari0 = bulanLalu(sampai), ubahan = await bacaKalender(dari0, sampai);
    const prin = [...new Set(((await db.execute(sql`SELECT DISTINCT ${kunciPrincipal(sql`o.cabang`)} AS p FROM omzet_barang_hari o WHERE o.salesman_id IN (SELECT id FROM accurate_employee WHERE number = ANY(${daftar(baris.map((b) => b.salesCode))})) AND o.tanggal BETWEEN ${dari0}::date AND ${sampai}::date`)).rows as { p: string }[]).map((x) => x.p))];
    const setara = prin.flatMap((p) => { const t = tanggalSetara(sampai, ubahan, p); return t ? [{ p, ...t }] : []; });
    if (setara.length === 0) return null;
    const P0 = kunciPrincipal(sql`o.cabang`), kini = sql`o.tanggal BETWEEN ${dari}::date AND ${sampai}::date`, lalu = sql`o.tanggal BETWEEN ${dari0}::date AND h.a0`;
    const lain = (waktu: SQL) => sql`EXISTS (SELECT 1 FROM omzet_barang_hari o JOIN h ON h.p = ${P0} WHERE o.customer_no = t.no AND ${P0} = t.p AND ${waktu} AND o.dpp > 0 AND o.salesman_id NOT IN (SELECT id FROM e))`;
    const { rows: [r] } = await db.execute(sql`WITH h AS MATERIALIZED (SELECT * FROM unnest(${daftar(setara.map((x) => x.p))}, ${daftar(setara.map((x) => x.sampai))}::date[]) AS h(p, a0)),
        e AS MATERIALIZED (SELECT id FROM accurate_employee WHERE number = ANY(${daftar(baris.map((b) => b.salesCode))})),
        x AS MATERIALIZED (SELECT o.customer_no AS no, o.item_no AS item, ${P0} AS p, coalesce(sum(o.dpp) FILTER (WHERE ${kini}), 0) AS v1, coalesce(sum(o.qty) FILTER (WHERE ${kini}), 0) AS q1,
                coalesce(sum(o.dpp) FILTER (WHERE ${lalu}), 0) AS v0, coalesce(sum(o.qty) FILTER (WHERE ${lalu}), 0) AS q0
            FROM omzet_barang_hari o JOIN h ON h.p = ${P0} WHERE o.salesman_id IN (SELECT id FROM e) AND (${kini} OR ${lalu}) GROUP BY 1, 2, 3),
        t0 AS MATERIALIZED (SELECT no, p, sum(v1) AS v1, sum(v0) AS v0 FROM x GROUP BY 1, 2),
        t AS MATERIALIZED (SELECT t.*, CASE WHEN t.v0 <= 0 AND t.v1 > 0 THEN CASE WHEN ${lain(lalu)} THEN 'pindah_masuk' ELSE 'toko_baru' END WHEN t.v1 <= 0 AND t.v0 > 0 THEN CASE WHEN ${lain(kini)} THEN 'pindah_keluar' ELSE 'toko_berhenti' END END AS jenis FROM t0 t),
        u AS MATERIALIZED (SELECT x.*, coalesce(t.jenis, CASE WHEN x.v0 = 0 AND x.q0 = 0 THEN 'barang_baru' WHEN x.v1 = 0 AND x.q1 = 0 THEN 'barang_berhenti' ELSE 'tetap' END) AS jenis,
            CASE WHEN t.jenis IS NULL AND x.q1 > 0 AND x.q0 > 0 AND x.v1 > 0 AND x.v0 > 0 THEN (x.v1 / x.q1 - x.v0 / x.q0) * x.q1 ELSE 0 END AS harga FROM x JOIN t ON t.no = x.no AND t.p = x.p),
        s AS (SELECT CASE WHEN jenis = 'tetap' THEN 'jumlah' ELSE jenis END AS jenis, sum(v1 - v0 - harga) AS n FROM u GROUP BY 1 UNION ALL SELECT 'harga', sum(harga) FROM u HAVING sum(harga) <> 0),
        tk AS (SELECT no AS kode, sum(v1) AS kini, sum(v0) AS lalu FROM t GROUP BY 1),
        bk AS (SELECT item AS kode, sum(v1) AS kini, sum(v0) AS lalu, sum(harga) AS harga, sum(v1) FILTER (WHERE harga <> 0) / nullif(sum(v1 - harga) FILTER (WHERE harga <> 0), 0) - 1 AS ph FROM u GROUP BY 1)
        SELECT (SELECT coalesce(sum(v1), 0) FROM x)::float8 AS kini, (SELECT coalesce(sum(v0), 0) FROM x)::float8 AS lalu,
            (SELECT coalesce(json_agg(json_build_object('jenis', jenis, 'nilai', round(n)::float8) ORDER BY abs(n) DESC), '[]') FROM s WHERE round(n) <> 0) AS sebab,
            (SELECT coalesce(json_agg(json_build_object('kode', kode, 'nama', coalesce((SELECT max(c.name) FROM customer c WHERE c."customerNo" = kode), kode), 'kini', kini::float8, 'lalu', lalu::float8) ORDER BY kini - lalu), '[]')
                FROM (SELECT *, row_number() OVER (ORDER BY kini - lalu, kode) AS a, row_number() OVER (ORDER BY kini - lalu DESC, kode) AS z FROM tk WHERE round(kini - lalu) <> 0) q WHERE a <= ${TERATAS} OR z <= ${TERATAS}) AS toko,
            (SELECT coalesce(json_agg(json_build_object('kode', kode, 'nama', coalesce((SELECT max(i.name) FROM item i WHERE i.no = kode), kode), 'kini', kini::float8, 'lalu', lalu::float8, 'harga', round(harga)::float8, 'persenHarga', round(ph * 100, 1)::float8) ORDER BY kini - lalu), '[]')
                FROM (SELECT *, row_number() OVER (ORDER BY kini - lalu, kode) AS a, row_number() OVER (ORDER BY kini - lalu DESC, kode) AS z FROM bk WHERE round(kini - lalu) <> 0) q WHERE a <= ${TERATAS} OR z <= ${TERATAS}) AS barang`);
    const h = r as Pick<PerubahanOmzet, "kini" | "lalu" | "toko" | "barang"> & { sebab: { jenis: SebabOmzet; nilai: number }[] }, satu = new Set(setara.map((x) => x.sampai)).size === 1;
    // Tiap sebab dibulatkan ke rupiah; sisa pembulatannya masuk ke sebab terbesar supaya jumlahnya tetap sama dengan selisihnya.
    h.kini = Math.round(h.kini); h.lalu = Math.round(h.lalu);
    if (h.sebab.length) h.sebab[0].nilai += h.kini - h.lalu - h.sebab.reduce((n, x) => n + x.nilai, 0);
    return { ...h, sampai, pembanding: satu ? setara[0].sampai : null, hariKe: setara[0].hariKe };
}

// ── Hasil program promo (Q75) ────────────────────────────────────────────────
export type BarisPromo = ReturnType<typeof nilaiPromo> & { principal: string; surat: string; label: string; channel: string; dari: string; sampai: string; barang: number; promo: AngkaPromo | null; lain: AngkaPromo | null };
/** Program yang aktif di bulan itu. Yang bisa dinilai: mulai di bulan itu, menyebut barang, dan tidak dibatasi ke toko tertentu. */
export async function hasilPromo(baris: readonly BarisKinerja[], periode: string, hariIni: string): Promise<{ periode: string; sampai: string | null; baris: BarisPromo[] }> {
    const dari = `${periode}-01`, [y, m] = periode.split("-").map(Number), akhir = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), dari0 = bulanLalu(dari), prin = [...new Set(baris.map((b) => rapi(b.principle)))];
    const [{ rows: [s] }, { rows }, ubahan] = await Promise.all([
        db.execute(sql`SELECT to_char(max(tanggal), 'YYYY-MM-DD') AS t FROM omzet_hari_status WHERE tanggal BETWEEN ${dari}::date AND ${akhir}::date AND tanggal < ${hariIni}::date`),
        db.execute(sql`SELECT principal, surat_program AS surat, max(coalesce(nullif(promo_label, ''), promo_group, '')) AS label, upper(coalesce(max(channel), '')) AS channel, to_char(min(period_start), 'YYYY-MM-DD') AS dari, to_char(max(period_end), 'YYYY-MM-DD') AS sampai,
                coalesce(array_agg(DISTINCT item_code) FILTER (WHERE btrim(coalesce(item_code, '')) <> ''), '{}') AS barang, bool_or(btrim(coalesce(item_code, '')) = '') AS "tanpaBarang",
                bool_or(btrim(customer_code) <> '' OR btrim(outlet_list) <> '') AS khusus, bool_or(first_po) AS po
            FROM promo_rule WHERE active AND ${kunciPrincipal(sql`principal`)} = ANY(${daftar(prin)}) AND period_start <= ${akhir}::date AND period_end >= ${dari0}::date GROUP BY 1, 2 ORDER BY 1, 2`),
        bacaKalender(dari0, akhir),
    ]);
    type R = { principal: string; surat: string; label: string; channel: string; dari: string; sampai: string; barang: string[]; tanpaBarang: boolean; khusus: boolean; po: boolean };
    const semua = rows as R[], batas = (s as { t: string | null }).t, kini = semua.filter((r) => r.sampai >= dari), kode = daftar(baris.map((b) => b.salesCode));
    // Jendela = principal, tanggal, dan channel yang sama: barang pembandingnya juga sama, jadi dihitung sekali walau programnya banyak.
    const nilai: { i: number; k: number; barang: string[] }[] = [], jendela = new Map<string, { k: number; p: string; dari: string; ujung: string; lalu0: string; lalu1: string; kat: string[] | null; buang: string[] }>();
    const calon = kini.map((r, i): BarisPromo => {
        const dasar = { principal: r.principal, surat: r.surat, label: r.label, channel: r.channel, dari: r.dari, sampai: r.sampai, barang: r.barang.length }, belum = (sebab: string): BarisPromo => ({ ...dasar, hasil: "belum", persen: null, persenLain: null, efek: null, sebab, promo: null, lain: null });
        if (!batas || batas < r.dari) return belum("Faktur sejak program ini mulai belum dihitung.");
        if (r.dari < dari) return belum("Sudah berjalan sejak bulan sebelumnya, jadi tidak ada bulan tanpa promo sebagai pembanding.");
        if (r.tanpaBarang || r.barang.length === 0) return belum("Berlaku untuk nilai nota, bukan barang tertentu.");
        if (r.khusus) return belum("Hanya untuk toko tertentu.");
        if (r.po) return belum("Hanya untuk PO pertama.");
        const p = rapi(r.principal), ujung = batas < r.sampai ? batas : r.sampai, t1 = tanggalSetara(ujung, ubahan, p), t0 = r.dari === dari ? null : tanggalSetara(tambahHari(r.dari, -1), ubahan, p);
        if (!t1) return belum("Belum ada hari kerja sejak program ini mulai.");
        const mulai0 = t0 ? tambahHari(t0.sampai, 1) : dari0;
        // Barang yang promonya berbeda antara dua bulan itu bukan pembanding; promo yang sama-sama berjalan di kedua bulan tidak mengganggu.
        const beda = semua.filter((x) => rapi(x.principal) === p && !(x.dari <= mulai0 && x.sampai >= ujung)), lama = beda.filter((x) => x.surat !== r.surat && x.dari <= t1.sampai && x.sampai >= mulai0);
        const juga = lama.find((x) => x.barang.some((i) => r.barang.includes(i)) && (!x.channel || !r.channel || x.channel === r.channel));
        if (juga) return belum(`Bulan lalu barang ini juga berpromo (${juga.surat}).`);
        const buang = [...new Set(beda.flatMap((x) => x.barang))], kategori = r.channel === "GT" ? ["GT", "TT"] : r.channel && r.channel !== "ALL" ? [r.channel] : null;
        const kunci = JSON.stringify([p, r.dari, ujung, mulai0, t1.sampai, kategori]), w = jendela.get(kunci) ?? { k: jendela.size, p, dari: r.dari, ujung, lalu0: mulai0, lalu1: t1.sampai, kat: kategori, buang };
        jendela.set(kunci, w); nilai.push({ i, k: w.k, barang: r.barang });
        return belum("");
    });
    // Satu kueri untuk semua program: satu kueri per program menghabiskan sambungan basis data begitu programnya ratusan.
    const { rows: a } = nilai.length === 0 ? { rows: [] } : await db.execute(sql`WITH w AS MATERIALIZED (SELECT * FROM jsonb_to_recordset(${JSON.stringify([...jendela.values()])}::jsonb) AS x(k int, p text, dari date, ujung date, lalu0 date, lalu1 date, kat text[], buang text[])),
            pr AS MATERIALIZED (SELECT x.i, x.k, unnest(x.barang) AS item FROM jsonb_to_recordset(${JSON.stringify(nilai)}::jsonb) AS x(i int, k int, barang text[])), bu AS MATERIALIZED (SELECT w.k, unnest(w.buang) AS item FROM w),
            c AS MATERIALIZED (SELECT "customerNo" AS no, array_agg(DISTINCT upper(btrim(coalesce(category_name, '')))) AS kat FROM customer GROUP BY 1),
            o AS MATERIALIZED (SELECT ${kunciPrincipal(sql`o.cabang`)} AS p, o.tanggal AS t, o.customer_no AS no, o.item_no AS item, o.dpp, c.kat FROM omzet_barang_hari o LEFT JOIN c ON c.no = o.customer_no
                WHERE o.tanggal BETWEEN ${dari0}::date AND ${batas ?? akhir}::date AND o.salesman_id IN (SELECT id FROM accurate_employee WHERE number = ANY(${kode}))),
            b AS MATERIALIZED (SELECT w.k, o.item, o.no, o.t >= w.dari AS kini, sum(o.dpp) AS v, bool_or(o.dpp > 0) AS beli FROM w JOIN o ON o.p = w.p AND (o.t BETWEEN w.dari AND w.ujung OR o.t BETWEEN w.lalu0 AND w.lalu1) AND (w.kat IS NULL OR o.kat && w.kat) GROUP BY 1, 2, 3, 4),
            g AS (SELECT pr.i, true AS promo, b.no, b.kini, b.v, b.beli FROM pr JOIN b ON b.k = pr.k AND b.item = pr.item UNION ALL SELECT b.k, false, b.no, b.kini, b.v, b.beli FROM b LEFT JOIN bu ON bu.k = b.k AND bu.item = b.item WHERE bu.item IS NULL)
        SELECT i, promo, coalesce(sum(v) FILTER (WHERE kini), 0)::float8 AS kini, coalesce(sum(v) FILTER (WHERE NOT kini), 0)::float8 AS lalu,
            (count(DISTINCT no) FILTER (WHERE beli AND kini))::int AS toko, (count(DISTINCT no) FILTER (WHERE beli AND NOT kini))::int AS "tokoLalu" FROM g GROUP BY 1, 2`);
    const angka = new Map((a as (AngkaPromo & { i: number; promo: boolean })[]).map(({ i, promo, ...v }) => [`${i}|${promo}`, v])), ambil = (i: number, x: boolean): AngkaPromo => angka.get(`${i}|${x}`) ?? { kini: 0, lalu: 0, toko: 0, tokoLalu: 0 };
    const dinilai = new Map(nilai.map((x) => [x.i, x.k])), hasil = calon.map((b, i): BarisPromo => { const k = dinilai.get(i); return k === undefined ? b : { ...b, ...nilaiPromo(ambil(i, true), ambil(k, false)), promo: ambil(i, true), lain: ambil(k, false) }; });
    return { periode, sampai: batas, baris: hasil.sort((a, z) => Number(a.hasil === "belum") - Number(z.hasil === "belum") || (z.efek ?? 0) - (a.efek ?? 0)) };
}

// ── Tinjauan frekuensi sesudah satu putaran (Q1169) ──────────────────────────
/** JKS toko itu sekarang memakai frekuensi yang diusulkan. */
const JKS_IKUT = sql`EXISTS (SELECT 1 FROM jks_master j WHERE j.is_active AND j.sales_code = u.sales_code AND j.cust_code = u.cust_code AND j.principle = u.principle GROUP BY j.cust_code HAVING max(j.visit_frequency) = u.usulan)`;
/** Ada persetujuan yang lebih baru untuk toko yang sama: "kembalikan" yang lama tidak berlaku lagi, supaya Admin tidak membatalkan frekuensi yang baru disetujui. */
const ADA_BARU = sql`EXISTS (SELECT 1 FROM usulan_frekuensi v WHERE v.sales_code = u.sales_code AND v.cust_code = u.cust_code AND v.principle = u.principle AND v.putusan = 'disetujui' AND v.diputus_pada > u.tinjau_pada)`;
/** Tanggal faktur terakhir yang sudah dihitung jadwal malam. */
export const fakturTerakhir = async (hariIni: string) => ((await db.execute(sql`SELECT to_char(max(tanggal), 'YYYY-MM-DD') AS t FROM omzet_hari_status WHERE tanggal < ${hariIni}::date`)).rows[0] as { t: string | null }).t ?? tambahHari(hariIni, -1);
/** Jadwal malam: catat hari pertama JKS memakai frekuensi yang disetujui. Satu putaran dihitung sejak hari itu, bukan sejak disetujui. */
export async function catatFrekuensiDiterapkan(hariIni: string): Promise<number> {
    return (await db.execute(sql`UPDATE usulan_frekuensi u SET diterapkan_pada = ${hariIni}::date WHERE u.putusan = 'disetujui' AND u.diterapkan_pada IS NULL AND ${JKS_IKUT}`)).rowCount ?? 0;
}
export type TahapTinjauan = "menunggu_jks" | "berjalan" | "siap" | "kembalikan_jks" | "selesai";
export type BarisTinjauan = { id: string; salesCode: string; salesName: string; custCode: string; custName: string; principle: string; sekarang: number; usulan: number; frekuensiJks: number | null; disetujui: string; diterapkan: string | null; tahap: TahapTinjauan;
    selesaiPada: string | null; sebelum: AngkaFrekuensi | null; sesudah: AngkaFrekuensi | null; penilaian: ReturnType<typeof nilaiFrekuensi> | null; putusanTinjau: string | null; catatanTinjau: string | null };
/** Usulan yang disetujui, dari menunggu Admin mengubah JKS sampai ditinjau. `sampai` = tanggal faktur terakhir yang sudah dihitung. */
export async function tinjauanFrekuensi(kode: readonly string[] | null, sampai: string, id: string | null = null): Promise<BarisTinjauan[]> {
    const { rows } = await db.execute(sql`SELECT u.id, u.sales_code AS "salesCode", coalesce(sp.sales_name, u.sales_code) AS "salesName", u.cust_code AS "custCode", u.cust_name AS "custName", u.principle, u.sekarang, u.usulan,
            (SELECT max(j.visit_frequency)::int FROM jks_master j WHERE j.is_active AND j.sales_code = u.sales_code AND j.cust_code = u.cust_code AND j.principle = u.principle) AS "frekuensiJks",
            to_char(u.diputus_pada AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS disetujui, to_char(u.diterapkan_pada, 'YYYY-MM-DD') AS diterapkan, u.tinjau_putusan AS "putusanTinjau", u.tinjau_catatan AS "catatanTinjau", ${ADA_BARU} AS "adaBaru"
        FROM usulan_frekuensi u LEFT JOIN sales_profile sp ON sp.sales_code = u.sales_code
        WHERE u.putusan = 'disetujui' AND (${kode === null} OR u.sales_code = ANY(${daftar(kode ?? [])})) AND (${id === null} OR u.id = ${id ?? ""}) AND (u.tinjau_pada IS NULL OR u.tinjau_pada > now() - interval '60 days' OR (u.tinjau_putusan = 'kembalikan' AND ${JKS_IKUT} AND NOT ${ADA_BARU})) ORDER BY u.diputus_pada DESC`);
    type R = Omit<BarisTinjauan, "tahap" | "selesaiPada" | "sebelum" | "sesudah" | "penilaian"> & { adaBaru: boolean };
    const semua = rows as R[], perlu = semua.filter((r) => r.diterapkan && sampai >= tambahHari(r.diterapkan, PUTARAN_HARI - 1)), angka = new Map<string, { sebelum: AngkaFrekuensi; sesudah: AngkaFrekuensi }>();
    for (const p of new Set(perlu.map((r) => r.principle))) {
        const isi = perlu.filter((r) => r.principle === p), cari = await pelangganCabang(isi.map((r) => r.custCode), p);
        const q = await db.execute(sql`WITH u AS (SELECT * FROM unnest(${daftar(isi.map((r) => r.id))}, ${daftar(isi.map((r) => r.salesCode))}, ${daftar(isi.map((r) => r.custCode))}, ${daftar(isi.map((r) => cari(r.custCode)?.customerNo ?? ""))}, ${daftar(isi.map((r) => r.diterapkan!))}::date[]) AS u(id, sales, toko, no, t)),
                w AS (SELECT u.*, x.kini, u.t + x.a AS dari, u.t + x.b AS sampai FROM u CROSS JOIN (VALUES (false, ${-PUTARAN_HARI}::int, -1), (true, 0, ${PUTARAN_HARI - 1}::int)) AS x(kini, a, b))
            SELECT w.id, w.kini, (SELECT count(DISTINCT a.date) FROM ao_control_daily a WHERE a.cust_code = w.toko AND a.principle = ${p} AND a.checkin_at IS NOT NULL AND a.date BETWEEN to_char(w.dari, 'YYYY-MM-DD') AND to_char(w.sampai, 'YYYY-MM-DD'))::int AS kunjungan,
                (SELECT count(DISTINCT o.tanggal) FILTER (WHERE o.dpp > 0) FROM omzet_barang_hari o WHERE o.customer_no = w.no AND o.tanggal BETWEEN w.dari AND w.sampai)::int AS beli,
                (SELECT coalesce(sum(o.dpp), 0) FROM omzet_barang_hari o WHERE o.customer_no = w.no AND o.tanggal BETWEEN w.dari AND w.sampai)::float8 AS nilai FROM w`);
        for (const r of q.rows as (AngkaFrekuensi & { id: string; kini: boolean })[]) angka.set(r.id, { ...angka.get(r.id)!, [r.kini ? "sesudah" : "sebelum"]: { kunjungan: r.kunjungan, beli: r.beli, nilai: r.nilai } });
    }
    return semua.map(({ adaBaru, ...r }) => {
        const a = angka.get(r.id), tahap: TahapTinjauan = r.putusanTinjau ? (r.putusanTinjau === "kembalikan" && r.frekuensiJks === r.usulan && !adaBaru ? "kembalikan_jks" : "selesai") : !r.diterapkan ? "menunggu_jks" : a ? "siap" : "berjalan";
        return { ...r, tahap, selesaiPada: r.diterapkan ? tambahHari(r.diterapkan, PUTARAN_HARI) : null, sebelum: a?.sebelum ?? null, sesudah: a?.sesudah ?? null, penilaian: a ? nilaiFrekuensi(r.usulan > r.sekarang, a.sebelum, a.sesudah) : null };
    });
}
/** Putusan sesudah satu putaran. JKS tetap diubah Admin; `kembalikan` menaruhnya lagi di daftar yang harus diubah Admin. */
export async function putuskanTinjauan(d: { id: string; putusan: string; catatan: string; oleh: string; kode: readonly string[] | null; sampai: string }): Promise<{ galat: GalatOrder } | { id: string; salesCode: string }> {
    const tolak = (status: number, kode: string, error: string) => ({ galat: { status, kode, error } });
    if (d.putusan !== "pertahankan" && d.putusan !== "kembalikan") return tolak(400, "PUTUSAN_TIDAK_VALID", "Pilih pertahankan atau kembalikan.");
    if (d.putusan === "kembalikan" && d.catatan.trim().length < 5) return tolak(400, "ALASAN_KOSONG", "Tulis alasan mengembalikan frekuensi (minimal 5 huruf).");
    const [b] = await tinjauanFrekuensi(d.kode, d.sampai, d.id);
    if (!b) return tolak(404, "TIDAK_ADA", "Usulan ini tidak ditemukan di tim Anda.");
    if (b.tahap !== "siap") return tolak(409, "BELUM_WAKTUNYA", b.putusanTinjau ? "Usulan ini sudah ditinjau." : "Satu putaran kunjungan belum selesai.");
    const r = await db.execute(sql`UPDATE usulan_frekuensi SET tinjau_putusan = ${d.putusan}, tinjau_catatan = ${d.catatan.trim().slice(0, 300) || null}, tinjau_oleh = ${d.oleh}, tinjau_pada = now(), tinjau_bukti = ${JSON.stringify({ sebelum: b.sebelum, sesudah: b.sesudah, penilaian: b.penilaian })}::jsonb
        WHERE id = ${d.id} AND tinjau_putusan IS NULL RETURNING id`);
    return r.rows.length ? { id: d.id, salesCode: b.salesCode } : tolak(409, "SUDAH_DITINJAU", "Usulan ini sudah ditinjau.");
}
