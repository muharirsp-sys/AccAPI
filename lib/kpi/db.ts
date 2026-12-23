/*
 * Tujuan: Bacaan dan penyimpanan kamus + rekonsiliasi KPI (P0.6; owner Q285-Q288, Q291-Q294, Q678, Q1164): nilai per principal dari empat sumber, telusur sampai
 *   faktur dan retur, pengesahan definisi, dan laporan yang dibekukan saat diterbitkan.
 * Caller: app/api/kpi/route.ts, app/api/kpi/rekonsiliasi/route.ts. Dependensi: lib/db, ./kamus, ./nilai, lib/kpi-sales-db (kalender), form-kontrol/{omzet-barang,peluang-db},
 *   lib/insentif-{settings,sm-calc,value-source}. Main Functions: bacaKamus, sahkan, rekonsiliasi, telusur, daftarTerbitan, bacaTerbitan, terbitkan.
 * Side Effects: INSERT kpi_pengesahan dan kpi_terbitan. Selain itu hanya SELECT. Tidak menulis tabel insentif dan tidak memanggil Accurate.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { getBranchNilaiJual } from "@/lib/insentif-settings";
import { isOfficeRow } from "@/lib/insentif-sm-calc";
import { normalisasiBranch as rapi } from "@/lib/insentif-value-source";
import { bacaKalender } from "@/lib/kpi-sales-db";
import { hariTeks, kelengkapan } from "@/lib/form-kontrol/omzet-barang";
import { kodeDasar, kunciPrincipal as P, namaRapi } from "@/lib/form-kontrol/peluang-db";
import { METODE_NON_KAS, METODE_UANG } from "@/lib/kasir/rekonsiliasi";
import { selisihHari, tambahHari } from "@/lib/form-kontrol/saran-stok";
import { divisiRetur } from "@/lib/retur-divisi";
import { CATATAN_MIN, KAMUS, cariDefinisi, periksaPengesahan, statusDefinisi, type Definisi, type Pengesahan, type StatusDefinisi } from "./kamus";
import { jumlahkan, tanggalSetara, type NilaiPrincipal, type Rekonsiliasi } from "./nilai";

type Galat = { status: number; kode: string; error: string };
type Orang = { id: string; nama: string };
export const PERIODE = /^\d{4}-(0[1-9]|1[0-2])$/;
const akhirBulan = (periode: string) => { const [y, m] = periode.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
/** Nomor pelanggan tidak unik di salinan (pelanggan lama yang nonaktif): ambil satu saja, supaya nilai dokumennya tidak terhitung dobel. */
const DIVISI_PELANGGAN = sql`LEFT JOIN LATERAL (SELECT x.branch_id, x.branch_name FROM customer x WHERE x."customerNo" = r.customer_no ORDER BY coalesce(x.suspended, false), x.id DESC LIMIT 1) c ON true LEFT JOIN branch b ON b.id = c.branch_id`;
/** Divisi retur = seri nomornya; retur yang nomornya tidak menyebut divisi mengikuti divisi pelanggannya supaya totalnya tetap utuh (halaman ini seluruh perusahaan). */
const DIVISI_RETUR = sql`coalesce(${divisiRetur(sql`r.number`)}, b.name, c.branch_name)`;

// ── Kamus ────────────────────────────────────────────────────────────────────
export type BarisKamus = Definisi & { status: StatusDefinisi; putusan: { nama: string; pada: string; catatan: string } | null };
export async function bacaKamus(): Promise<BarisKamus[]> {
    const riwayat = (await db.execute(sql`SELECT kode, versi, keputusan, isi, catatan, nama, to_json(pada) AS pada FROM kpi_pengesahan ORDER BY id`)).rows as Pengesahan[];
    return KAMUS.map((d) => {
        const akhir = riwayat.filter((p) => p.kode === d.kode && p.versi === d.versi).at(-1);
        return { ...d, status: statusDefinisi(d, riwayat), putusan: akhir ? { nama: akhir.nama, pada: akhir.pada, catatan: akhir.catatan } : null };
    });
}
export async function sahkan(p: { kode: string; versi: number; keputusan: string; catatan: string }, izin: ReadonlySet<string>, oleh: Orang): Promise<{ galat: Galat } | { ok: true }> {
    const d = cariDefinisi(p.kode), galat = periksaPengesahan(d, p, izin);
    if (galat) return { galat };
    await db.execute(sql`INSERT INTO kpi_pengesahan (kode, versi, keputusan, isi, catatan, oleh, nama) VALUES (${d!.kode}, ${d!.versi}, ${p.keputusan}, ${JSON.stringify(d)}::jsonb, ${p.catatan.trim().slice(0, 500)}, ${oleh.id}, ${oleh.nama})`);
    return { ok: true };
}

// ── Rekonsiliasi ─────────────────────────────────────────────────────────────
/** Sales yang punya target untuk bulan itu. JKS hanya mewakili bulan berjalan; bulan lalu tanpa target unggahan = tidak ada pembagian target. */
async function salesBertarget(periode: string, hariIni: string): Promise<{ kode: Set<string>; dari: Rekonsiliasi["targetDari"] }> {
    const [y, m] = periode.split("-").map(Number), berjalan = hariIni.startsWith(periode);
    const { rows } = await db.execute(sql`SELECT sales_code AS kode, 'resmi' AS dari FROM sales_targets WHERE period_year = ${y} AND period_month = ${m} AND target_value > 0
        UNION SELECT sales_code, 'jks' FROM jks_master WHERE ${berjalan} AND is_active AND target_toko > 0`);
    const r = rows as { kode: string; dari: "resmi" | "jks" }[], resmi = new Set(r.filter((x) => x.dari === "resmi").map((x) => x.kode)), jks = r.filter((x) => x.dari === "jks").map((x) => x.kode);
    return { kode: new Set([...resmi, ...jks]), dari: !resmi.size ? (jks.length ? "jks" : null) : jks.some((k) => !resmi.has(k)) ? "campuran" : "resmi" };
}
type Golongan = "bertarget" | "tanpaTarget" | "kantor";
/** Faktur tanpa Sales diperlakukan seperti akun kantor: tidak ada orang yang bisa ditargetkan. */
const golongan = (kode: string, nama: string, target: ReadonlySet<string>): Golongan => (!kode || isOfficeRow(kode, nama) ? "kantor" : target.has(kode) ? "bertarget" : "tanpaTarget");

/** null = bulan itu belum punya faktur yang terhitung (atau sudah lewat dari ringkasan 6 bulan). */
export async function rekonsiliasi(periode: string, hariIni: string): Promise<Rekonsiliasi | null> {
    const dari = `${periode}-01`, akhir = akhirBulan(periode), berjalan = hariIni <= akhir, [y, m] = periode.split("-").map(Number), lalu = tambahHari(dari, -1);
    const [{ rows: [s] }, nilaiJual] = await Promise.all([db.execute(sql`SELECT to_char(max(tanggal), 'YYYY-MM-DD') AS t FROM omzet_hari_status WHERE tanggal BETWEEN ${dari}::date AND ${akhir}::date AND tanggal < ${hariIni}::date`), getBranchNilaiJual()]);
    if (!s.t) return null;
    // Semua sumber dipotong pada tanggal yang sama; bulan yang sudah selesai sampai akhir bulan.
    const sampai = berjalan ? s.t as string : akhir, rentang = sql`BETWEEN ${dari}::date AND ${sampai}::date`, teks = hariTeks(dari, sampai);
    const [ganda, faktur, barang, barangHari, sales, outlet, retur, closing, kas, hariKas, harian, lengkap, ubahan, target] = await Promise.all([
        db.execute(sql`SELECT count(*)::int AS n FROM (SELECT 1 FROM sales_invoice WHERE trans_date = ANY(${teks}) AND number LIKE 'INV%' GROUP BY number HAVING count(*) > 1) x`),
        db.execute(sql`SELECT ${P(sql`cabang_faktur`)} AS p, count(*)::int AS faktur, count(*) FILTER (WHERE dpp IS NULL)::int AS tanpa, coalesce(sum(total_amount) FILTER (WHERE dpp IS NULL), 0)::float8 AS "nilaiTanpa",
            coalesce(sum(dpp), 0)::float8 AS dpp, coalesce(sum(total_amount), 0)::float8 AS total FROM sales_invoice WHERE trans_date = ANY(${teks}) AND number LIKE 'INV%' GROUP BY 1`),
        db.execute(sql`SELECT ${P(sql`cabang`)} AS p, CASE WHEN count(*) = count(bruto) THEN sum(bruto)::float8 END AS bruto, sum(dpp)::float8 AS dpp, count(DISTINCT customer_no) FILTER (WHERE dpp > 0)::int AS ao,
            count(DISTINCT (customer_no, salesman_id)) FILTER (WHERE dpp > 0)::int AS "aoSales", count(DISTINCT (customer_no, tanggal)) FILTER (WHERE dpp > 0)::int AS ec FROM omzet_barang_hari WHERE tanggal ${rentang} GROUP BY 1`),
        db.execute(sql`SELECT ${P(sql`cabang`)} AS p, to_char(tanggal, 'YYYY-MM-DD') AS tanggal, sum(dpp)::float8 AS dpp, CASE WHEN count(*) = count(bruto) THEN sum(bruto)::float8 END AS bruto FROM omzet_barang_hari WHERE tanggal ${rentang} GROUP BY 1, 2`),
        db.execute(sql`SELECT ${P(sql`o.cabang`)} AS p, coalesce(e.number, '') AS kode, coalesce(max(e.name), '') AS nama, sum(o.dpp)::float8 AS dpp, to_char(max(o.tanggal) FILTER (WHERE o.dpp > 0), 'YYYY-MM-DD') AS akhir FROM omzet_barang_hari o LEFT JOIN accurate_employee e ON e.id = o.salesman_id WHERE o.tanggal ${rentang} GROUP BY 1, 2`),
        // Satu toko fisik = kode dasar sama dan namanya sama di semua divisi (Q1158); nama berbeda = perlu diperiksa, tidak ikut dihitung unik.
        db.execute(sql`WITH o AS MATERIALIZED (SELECT DISTINCT ${P(sql`cabang`)} AS p, customer_no AS no, ${kodeDasar(sql`customer_no`)} AS toko FROM omzet_barang_hari WHERE tanggal ${rentang} AND dpp > 0),
                c AS MATERIALIZED (SELECT ${kodeDasar(sql`c."customerNo"`)} AS toko, count(DISTINCT ${namaRapi(sql`c.name`)}) AS nama FROM customer c WHERE NOT coalesce(c.suspended, false) OR c."customerNo" IN (SELECT no FROM o) GROUP BY 1)
            SELECT o.p, count(DISTINCT o.toko) FILTER (WHERE c.nama = 1)::int AS outlet, count(DISTINCT o.toko) FILTER (WHERE c.nama IS DISTINCT FROM 1)::int AS periksa, grouping(o.p) = 1 AS semua FROM o LEFT JOIN c USING (toko) GROUP BY GROUPING SETS ((o.p), ())`),
        db.execute(sql`SELECT ${P(DIVISI_RETUR)} AS p, count(*)::int AS dokumen, coalesce(sum(r.total_amount), 0)::float8 AS nilai FROM sales_return r ${DIVISI_PELANGGAN} WHERE r.trans_date = ANY(${teks}) AND r.number NOT LIKE 'RSJ%' GROUP BY 1`),
        // Barisnya dipilih menurut bulan closing, sama seperti Insentif, apa pun tanggal barisnya; hanya bulan berjalan yang dipotong di tanggal data faktur.
        // Laporan Harian menulis tabel yang sama dengan nama supervisor di kolom cabang dan selalu DPP. Baris seperti itu bukan principal, dan divisi yang
        // pernah memuat PT itu tidak bisa dinilai (`campur`).
        db.execute(sql`WITH d AS MATERIALIZED (SELECT ${P(sql`branch`)} AS p, principle, sales_code AS sales, date, achieved_value_dpp AS v, ${P(sql`branch`)} IN (SELECT ${P(sql`name`)} FROM branch) AS kenal FROM sales_daily_progress
                WHERE period_year = ${y} AND period_month = ${m} ${berjalan ? sql`AND date <= ${sampai}` : sql``}),
                kena AS (SELECT DISTINCT ${P(sql`branch`)} AS p FROM sales_daily_progress WHERE principle IN (SELECT principle FROM d WHERE NOT kenal))
            SELECT p, kenal, sales, count(*)::int AS baris, sum(v)::float8 AS nilai, max(date) AS sampai, p IN (SELECT p FROM kena) AS campur FROM d GROUP BY 1, 2, 3`),
        // Hanya metode uang; pelunasan retur dan ayat silang (OTHERS) bukan uang masuk. Metode yang belum dikenal tidak ditebak.
        db.execute(sql`SELECT ${P(sql`s.cabang_faktur`)} AS p, coalesce(sum(f.invoice_payment) FILTER (WHERE k.metode = ANY(${sql.param([...METODE_UANG])}::text[])), 0)::float8 AS nilai,
            count(*) FILTER (WHERE k.metode <> ALL(${sql.param([...METODE_UANG, METODE_NON_KAS])}::text[]))::int AS asing FROM kasir_pelunasan k JOIN kasir_pelunasan_faktur f USING (database_id, pelunasan_id) LEFT JOIN sales_invoice s ON s.id = f.faktur_id WHERE k.tanggal ${rentang} GROUP BY 1`),
        db.execute(sql`SELECT count(DISTINCT tanggal)::int AS n FROM kasir_pelunasan_baca WHERE tanggal ${rentang} AND lengkap_pada IS NOT NULL`),
        db.execute(sql`SELECT ${P(sql`cabang`)} AS p, to_char(tanggal, 'YYYY-MM-DD') AS tanggal, sum(dpp)::float8 AS dpp FROM omzet_barang_hari WHERE tanggal BETWEEN ${`${lalu.slice(0, 8)}01`}::date AND ${lalu}::date GROUP BY 1, 2`),
        kelengkapan(dari, sampai), bacaKalender(`${lalu.slice(0, 8)}01`, akhir), salesBertarget(periode, hariIni),
    ]);
    type R = { p: string } & Record<string, number>;
    const peta = (r: { rows: unknown[] }) => new Map((r.rows as R[]).map((x) => [x.p, x]));
    const F = peta(faktur), B = peta(barang), T = peta(retur), K = peta(kas), O = peta({ rows: outlet.rows.filter((x) => !x.semua) }), perluKas = selisihHari(dari, sampai) + 1, terbaca = (hariKas.rows[0] as { n: number }).n;
    const gol = new Map<string, Record<Golongan, number>>();
    const jual = sales.rows as { p: string; kode: string; nama: string; dpp: number; akhir: string | null }[];
    for (const r of jual) {
        const g = gol.get(r.p) ?? { bertarget: 0, tanpaTarget: 0, kantor: 0 };
        g[golongan(r.kode, r.nama, target.kode)] += r.dpp; gol.set(r.p, g);
    }
    const tutup = closing.rows as { p: string; kenal: boolean; sales: string; baris: number; nilai: number; sampai: string; campur: boolean }[];
    const kini = barangHari.rows as { p: string; tanggal: string; dpp: number; bruto: number | null }[];
    /** Faktur dibandingkan dengan file closing sampai tanggal terakhir di file itu. File diunggah per SM, jadi kelengkapannya juga dilihat per Sales. */
    const banding = (p: string): Pick<NilaiPrincipal, "realisasi" | "closing"> => {
        const c = tutup.filter((x) => x.kenal && !x.campur && x.p === p);
        if (!c.length) return { realisasi: null, closing: null };
        const sampaiFile = c.reduce((t, x) => (x.sampai > t ? x.sampai : t), ""), h = kini.filter((x) => x.p === p), masuk = h.filter((x) => x.tanggal <= sampaiFile);
        const salesBelum = c.filter((x) => jual.some((j) => j.p === p && j.kode === x.sales && j.akhir !== null && j.akhir > x.sampai)).length;
        return { realisasi: c.reduce((n, x) => n + x.nilai, 0), closing: { sampai: sampaiFile, salesBelum, dpp: masuk.reduce((n, x) => n + x.dpp, 0), bruto: masuk.some((x) => x.bruto === null) ? null : masuk.reduce((n, x) => n + x.bruto!, 0), lengkap: salesBelum === 0 && !h.some((x) => x.tanggal > sampaiFile && x.dpp > 0) } };
    };
    const hari = harian.rows as { p: string; tanggal: string; dpp: number }[];
    // Principal yang bulan lalu menjual tetapi bulan ini belum ikut tampil; tanpa barisnya, pertumbuhan perusahaan terlihat lebih tinggi dari sebenarnya.
    const baris = [...new Set([...F.keys(), ...B.keys(), ...T.keys(), ...tutup.flatMap((x) => (x.kenal ? [x.p] : [])), ...K.keys(), ...hari.map((h) => h.p)])].map((p): NilaiPrincipal => {
        const f = F.get(p), b = B.get(p), t = tanggalSetara(sampai, ubahan, p), sebelum = hari.filter((h) => h.p === p);
        return { principal: p, faktur: f?.faktur ?? 0, tanpaRincian: f?.tanpa ?? 0, nilaiTanpaRincian: f?.nilaiTanpa ?? 0, dpp: f?.dpp ?? 0, total: f?.total ?? 0, bruto: b ? b.bruto ?? null : 0, dppBarang: b?.dpp ?? 0,
            retur: T.get(p)?.nilai ?? 0, dokumenRetur: T.get(p)?.dokumen ?? 0, ...banding(p), penerimaan: terbaca < perluKas || K.get(p)?.asing ? null : K.get(p)?.nilai ?? 0,
            ...(gol.get(p) ?? { bertarget: 0, tanpaTarget: 0, kantor: 0 }), ao: b?.ao ?? 0, aoSales: b?.aoSales ?? 0, ec: b?.ec ?? 0, outlet: O.get(p)?.outlet ?? 0, outletPeriksa: O.get(p)?.periksa ?? 0,
            setara: t && sebelum.length ? { ...t, nilai: sebelum.reduce((n, h) => n + (h.tanggal <= t.sampai ? h.dpp : 0), 0) } : null };
    }).sort((a, z) => z.dppBarang - a.dppBarang || z.total - a.total || a.principal.localeCompare(z.principal));
    const semua = outlet.rows.find((x) => x.semua) as { outlet: number; periksa: number } | undefined, total = jumlahkan(baris, { outlet: semua?.outlet ?? 0, outletPeriksa: semua?.periksa ?? 0 });
    return { periode, sampai, berjalan, targetDari: target.dari, baris, total, nilaiJual: [...nilaiJual],
        kelengkapan: { faktur: total.faktur, nomorGanda: (ganda.rows[0] as { n: number }).n, tanpaRincian: total.tanpaRincian, nilaiTanpaRincian: total.nilaiTanpaRincian, hariBelum: lengkap.belum, hariKas: { terbaca, perlu: perluKas },
            metodeAsing: (kas.rows as R[]).reduce((n, x) => n + x.asing, 0), closingAsing: tutup.reduce((n, x) => n + (x.kenal ? 0 : x.baris), 0) } };
}

// ── Telusur sampai dokumen (Q288) ────────────────────────────────────────────
export const JENIS_TELUSUR = ["sales", "toko", "faktur", "retur", "tanpa_rincian", "nomor_ganda", "outlet_periksa"] as const;
export type JenisTelusur = (typeof JENIS_TELUSUR)[number];
export type BarisTelusur = { kode: string; nama: string; rincian: string; nilai: number; golongan?: Golongan; tanggal?: string };
export type Telusur = { jenis: JenisTelusur; baris: BarisTelusur[]; jumlah: number; nilai: number };
/** Daftar dipotong di layar, tetapi jumlah dan nilainya selalu dari seluruh baris supaya bisa dicocokkan dengan rekonsiliasi. */
const MAKS_BARIS = 300;
export async function telusur(q: { periode: string; sampai: string; jenis: JenisTelusur; principal: string; sales: string; toko: string }, hariIni: string): Promise<Telusur> {
    const dari = `${q.periode}-01`, rentang = sql`BETWEEN ${dari}::date AND ${q.sampai}::date`, teks = hariTeks(dari, q.sampai), diP = (k: ReturnType<typeof sql>) => sql`${P(k)} = ${rapi(q.principal)}`;
    const milikSales = sql`coalesce(e.number, '') = ${q.sales}`;
    const isi = q.jenis === "sales" ? sql`SELECT coalesce(e.number, '') AS kode, coalesce(max(e.name), 'Faktur tanpa Sales') AS nama, count(DISTINCT o.customer_no) FILTER (WHERE o.dpp > 0) || ' toko, ' || count(DISTINCT (o.customer_no, o.tanggal)) FILTER (WHERE o.dpp > 0) || ' transaksi' AS rincian, sum(o.dpp)::float8 AS nilai
                FROM omzet_barang_hari o LEFT JOIN accurate_employee e ON e.id = o.salesman_id WHERE o.tanggal ${rentang} AND ${diP(sql`o.cabang`)} GROUP BY 1`
        : q.jenis === "toko" ? sql`SELECT o.customer_no AS kode, coalesce((SELECT max(c.name) FROM customer c WHERE c."customerNo" = o.customer_no), o.customer_no) AS nama, count(DISTINCT o.tanggal) || ' hari transaksi' AS rincian, sum(o.dpp)::float8 AS nilai
                FROM omzet_barang_hari o LEFT JOIN accurate_employee e ON e.id = o.salesman_id WHERE o.tanggal ${rentang} AND ${diP(sql`o.cabang`)} AND ${milikSales} GROUP BY 1`
        : q.jenis === "faktur" ? sql`SELECT s.number AS kode, coalesce(s.customer_name, s.customer_no) AS nama, s.trans_date AS rincian, coalesce(s.dpp, 0)::float8 AS nilai
                FROM sales_invoice s LEFT JOIN accurate_employee e ON e.id = s.salesman_id WHERE s.trans_date = ANY(${teks}) AND s.number LIKE 'INV%' AND ${diP(sql`s.cabang_faktur`)} AND ${milikSales} AND btrim(s.customer_no) = ${q.toko}`
        : q.jenis === "retur" ? sql`SELECT r.number AS kode, coalesce(r.customer_name, r.customer_no) AS nama, r.trans_date AS rincian, coalesce(r.total_amount, 0)::float8 AS nilai
                FROM sales_return r ${DIVISI_PELANGGAN} WHERE r.trans_date = ANY(${teks}) AND r.number NOT LIKE 'RSJ%' AND ${diP(DIVISI_RETUR)}`
        : q.jenis === "tanpa_rincian" ? sql`SELECT number AS kode, coalesce(customer_name, customer_no) AS nama, trans_date AS rincian, coalesce(total_amount, 0)::float8 AS nilai FROM sales_invoice WHERE trans_date = ANY(${teks}) AND number LIKE 'INV%' AND dpp IS NULL`
        : q.jenis === "nomor_ganda" ? sql`SELECT number AS kode, coalesce(max(customer_name), max(customer_no)) AS nama, count(*) || ' salinan, ' || max(trans_date) AS rincian, coalesce(sum(total_amount), 0)::float8 AS nilai FROM sales_invoice
                WHERE trans_date = ANY(${teks}) AND number LIKE 'INV%' GROUP BY number HAVING count(*) > 1`
        : sql`SELECT toko AS kode, coalesce(string_agg(DISTINCT c.name, ' / '), 'Tidak ada di master pelanggan') AS nama, count(DISTINCT c."customerNo") || ' kode divisi' AS rincian, max(o.dpp)::float8 AS nilai
                FROM (SELECT ${kodeDasar(sql`customer_no`)} AS toko, sum(dpp) AS dpp, array_agg(DISTINCT customer_no) AS no FROM omzet_barang_hari WHERE tanggal ${rentang} AND dpp > 0 GROUP BY 1) o
                LEFT JOIN customer c ON ${kodeDasar(sql`c."customerNo"`)} = o.toko AND (NOT coalesce(c.suspended, false) OR c."customerNo" = ANY(o.no)) GROUP BY 1 HAVING count(DISTINCT ${namaRapi(sql`c.name`)}) <> 1`;
    const { rows } = await db.execute(sql`SELECT x.*, (count(*) OVER ())::int AS jumlah, (sum(nilai) OVER ())::float8 AS total FROM (${isi}) x ORDER BY nilai DESC, kode LIMIT ${MAKS_BARIS}`);
    const r = rows as (BarisTelusur & { jumlah: number; total: number })[], target = q.jenis === "sales" ? (await salesBertarget(q.periode, hariIni)).kode : null;
    return { jenis: q.jenis, jumlah: r[0]?.jumlah ?? 0, nilai: r[0]?.total ?? 0, baris: r.map((x) => ({ kode: x.kode, nama: x.nama, rincian: x.rincian, nilai: x.nilai, ...(target && { golongan: golongan(x.kode, x.nama, target) }) })) };
}

// ── Terbitan (Q293, Q678) ────────────────────────────────────────────────────
export type Terbitan = { id: number; periode: string; ke: number; sampai: string; catatan: string; nama: string; pada: string };
export type IsiTerbitan = Terbitan & { isi: Rekonsiliasi; definisi: { kode: string; versi: number; status: string }[] };
const KOLOM_TERBITAN = sql`id::int, periode, ke, to_char(sampai, 'YYYY-MM-DD') AS sampai, catatan, nama, to_json(pada) AS pada`;
export const daftarTerbitan = async (periode: string) => (await db.execute(sql`SELECT ${KOLOM_TERBITAN} FROM kpi_terbitan WHERE periode = ${periode} ORDER BY ke DESC`)).rows as Terbitan[];
export const bacaTerbitan = async (id: number) => ((await db.execute(sql`SELECT ${KOLOM_TERBITAN}, isi, definisi FROM kpi_terbitan WHERE id = ${id}`)).rows[0] as IsiTerbitan | undefined) ?? null;

/** Bekukan angka dan versi definisinya. Terbitan kedua untuk bulan yang sama wajib menjelaskan apa yang berubah; terbitan lama tidak pernah diganti. */
export async function terbitkan(p: { periode: string; ke: number; catatan: string }, oleh: Orang, hariIni: string): Promise<{ galat: Galat } | { id: number }> {
    const tolak = (status: number, kode: string, error: string) => ({ galat: { status, kode, error } }), catatan = p.catatan.trim().slice(0, 1000);
    if (!PERIODE.test(p.periode)) return tolak(400, "PERIODE_TIDAK_VALID", "Pilih bulan laporan.");
    if (p.ke > 1 && catatan.length < CATATAN_MIN) return tolak(400, "CATATAN_KURANG", `Jelaskan yang berubah sejak terbitan sebelumnya (minimal ${CATATAN_MIN} huruf).`);
    const [isi, kamus] = await Promise.all([rekonsiliasi(p.periode, hariIni), bacaKamus()]);
    if (!isi) return tolak(404, "BELUM_ADA_DATA", "Bulan ini belum punya faktur yang terhitung.");
    if (isi.total.bruto === null) return tolak(409, "BRUTO_BELUM_DIHITUNG", "Penjualan bruto bulan ini belum selesai dihitung. Terbitkan sesudah hitungan malam selesai.");
    // `ke` datang dari layar: dua orang yang menerbitkan bersamaan menghasilkan satu terbitan, bukan dua yang saling tidak tahu.
    const r = await db.execute(sql`INSERT INTO kpi_terbitan (periode, ke, sampai, isi, definisi, catatan, oleh, nama)
        SELECT ${p.periode}, ${p.ke}::int, ${isi.sampai}::date, ${JSON.stringify(isi)}::jsonb, ${JSON.stringify(kamus.map((d) => ({ kode: d.kode, versi: d.versi, status: d.status })))}::jsonb, ${catatan}, ${oleh.id}, ${oleh.nama}
        WHERE ${p.ke}::int = (SELECT coalesce(max(ke), 0) + 1 FROM kpi_terbitan WHERE periode = ${p.periode}) ON CONFLICT (periode, ke) DO NOTHING RETURNING id::int`);
    return r.rows.length ? { id: (r.rows[0] as { id: number }).id } : tolak(409, "SUDAH_TERBIT", "Bulan ini baru saja diterbitkan. Muat ulang halaman.");
}
