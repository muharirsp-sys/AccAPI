/*
 * Tujuan: Bacaan KPI Sales (owner 22 Des 2026; Q1163–Q1169): Value/AO/EC bulan berjalan dari omzet_barang_hari dibanding target dan kalender kerja, corong
 *   kunjungan yang dipisah per tahap, perubahan penugasan tengah bulan, bukti diagnosis, usulan frekuensi, dan ubahan kalender. Tidak dipakai hitungan insentif.
 * Caller: app/api/form-kontrol/{kinerja,beranda,analisis}/route.ts, lib/form-kontrol/beranda-sales.ts, lib/{analisis,tindakan}-sales-db. lib/kpi/db (bacaKalender).
 * Dependensi: lib/db, ./kpi-sales, ./kpi/rencana-db, ./kalender-kerja, form-kontrol/{pola-beli,peluang-db}, ./retur-divisi.
 * Main Functions: bacaKalender, tambahKalender, kinerjaSales, rincianSales, polaToko, putuskanFrekuensi.
 * Side Effects: INSERT kalender_kerja / usulan_frekuensi. Selain itu hanya SELECT. Tidak memanggil Accurate.
 * Omzet dihitung ulang tiap beberapa menit (lib/form-kontrol/omzet-segar), termasuk hari ini; umur angkanya (`sampai`, `jam`, `tuntas`) selalu ikut dikirim.
 */
import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { hariKerja, progresBulan, type UbahanKalender } from "./kalender-kerja";
import { diagnosis, jumlahKunjungan, laju, periksaBukti, perubahanPenugasan, statusLaju, type Bukti, type HariKunjungan, type Kpi, type Kunjungan, type Perubahan, type Status, type Temuan } from "./kpi-sales";
import { bacaRencana } from "./kpi/rencana-db";
import { polaBeli, usulanFrekuensi, type HariBeli, type PolaBeli, type UsulanFrekuensi } from "./form-kontrol/pola-beli";
import { tambahHari } from "./form-kontrol/saran-stok";
import { hariTeks } from "./form-kontrol/omzet-barang";
import { kodeDasar, kunciPrincipal } from "./form-kontrol/peluang-db";
import { pelangganCabang } from "./form-kontrol/db";
import { ringkasNotaRute } from "./form-kontrol/nota-db";
import type { GalatOrder } from "./order-cabang";
import { divisiRetur } from "./retur-divisi";

const daftar = (x: readonly string[]) => sql`${sql.param([...x])}::text[]`;
const awalBulan = (t: string) => `${t.slice(0, 8)}01`;

// ── Kalender ─────────────────────────────────────────────────────────────────
/** Ubahan yang berlaku sepanjang rentang, urut lama ke baru (hariKerja memakai yang terakhir). */
export async function bacaKalender(dari: string, sampai: string): Promise<(UbahanKalender & { id: number; oleh: string })[]> {
    return (await db.execute(sql`SELECT id::int, to_char(tanggal, 'YYYY-MM-DD') AS tanggal, principle, kerja, keterangan, dibuat_oleh AS oleh FROM kalender_kerja
        WHERE tanggal BETWEEN ${dari}::date AND ${sampai}::date ORDER BY id`)).rows as (UbahanKalender & { id: number; oleh: string })[];
}
export async function tambahKalender(u: UbahanKalender & { oleh: string }): Promise<{ galat: GalatOrder } | { id: string }> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(u.tanggal) || Number.isNaN(Date.parse(u.tanggal))) return { galat: { status: 400, kode: "TANGGAL_TIDAK_VALID", error: "Isi tanggal." } };
    if (u.keterangan.trim().length < 3) return { galat: { status: 400, kode: "KETERANGAN_KOSONG", error: "Isi keterangan, misalnya nama hari libur." } };
    const r = await db.execute(sql`INSERT INTO kalender_kerja (tanggal, principle, kerja, keterangan, dibuat_oleh) VALUES (${u.tanggal}::date, ${u.principle.trim()}, ${u.kerja}, ${u.keterangan.trim().slice(0, 120)}, ${u.oleh}) RETURNING id::text`);
    return { id: (r.rows[0] as { id: string }).id };
}

// ── KPI bulan berjalan ───────────────────────────────────────────────────────
export type BarisKinerja = { salesCode: string; salesName: string; spvName: string | null; principle: string; nyata: Record<Kpi, number>;
    /** `nyata` tanpa hari ini: dasar laju dan perkiraan, karena hari ini belum selesai (owner 24 Des 2026: angkanya harus terkini). */
    nyataTuntas: Record<Kpi, number>; target: Record<Kpi, number | null>;
    /** Target resmi bulan ini belum diunggah: Value memakai jumlah target toko di JKS aktif. JKS tidak punya target AO/EC. */
    targetJks: boolean;
    laju: Record<Kpi, number | null>; status: Record<Kpi, Status>; diagnosis: ReturnType<typeof diagnosis>; kunjungan: Kunjungan | null;
    /** Hari kerja principalnya bulan ini sampai `tuntas`. */
    hari: { lewat: number; total: number };
    /** Rute atau target JKS berubah di tengah bulan (mutasi, impor ulang); null = tetap atau belum tercatat. */
    perubahan: Perubahan | null };
export type Kinerja = { baris: BarisKinerja[];
    /** Sales tanpa penjualan, target, dan kunjungan bulan ini (keluar atau belum mulai): tidak tampil per orang, tetapi wajib ikut hitungan tim supaya penjualannya bulan lalu tidak hilang. */
    diam: BarisKinerja[];
    /** Tanggal faktur terakhir yang terhitung. `jam` = jam hitungan bila tanggal itu hari ini. `tuntas` = tanggal terakhir sebelum hari ini; laju, hari kerja, dan banding bulan lalu berhenti di situ. */
    sampai: string; jam: string | null; tuntas: string | null; hari: { lewat: number; total: number }; fakturTanpaRincian: number; ubahan: UbahanKalender[] };

/** Kode pelanggan lengkap dan kode tokonya tanpa akhiran divisi: JKS bisa menyimpan salah satunya. */
const KODE_TOKO = (k: ReturnType<typeof sql>) => sql`(SELECT DISTINCT unnest(ARRAY[${k}, ${kodeDasar(k)}]) AS toko)`;
/** Hari yang dikerjakan pengganti. Hari pencabutan ikut hanya bila penggantinya sudah sempat check-in hari itu. */
const HARI_GANTI = sql`SELECT DISTINCT p.sales_code AS kode, d::date AS t FROM pengganti_kunjungan p CROSS JOIN LATERAL generate_series(p.dari, p.sampai, interval '1 day') d CROSS JOIN LATERAL (SELECT (p.dicabut_pada AT TIME ZONE 'Asia/Makassar')::date AS cabut) c
    WHERE c.cabut IS NULL OR d::date < c.cabut OR (d::date = c.cabut AND EXISTS (SELECT 1 FROM ao_control_daily v WHERE v.sales_code = p.sales_code AND v.petugas_id = p.petugas_id AND v.date = to_char(d, 'YYYY-MM-DD') AND v.checkin_at IS NOT NULL))`;
/** Order dianggap ditemukan atau difakturkan bila terjadi sampai sekian hari sesudah kunjungan. */
const JARAK_FAKTUR = 7;

/** Corong kunjungan sejak check-in PERTAMA Sales di bulan itu; Sales yang belum memakai layar kunjungan = null, bukan 0%. */
async function kunjunganBulan(kode: readonly string[], dari: string, hariIni: string, ubahan: UbahanKalender[], principleSales: (k: string) => string, rencana: Awaited<ReturnType<typeof bacaRencana>>): Promise<Map<string, Kunjungan>> {
    const { rows } = await db.execute(sql`WITH ganti AS MATERIALIZED (${HARI_GANTI}),
            -- Dibaca sejak seminggu sebelum bulannya: faktur awal bulan bisa berasal dari kunjungan akhir bulan lalu.
            a0 AS MATERIALIZED (SELECT a.id, a.sales_code AS kode, a.cust_code AS toko, ${kunciPrincipal(sql`a.principle`)} AS p, a.date::date AS t, a.status IN ('ordered', 'active') AS pesan, a.tujuan = 'cek_outlet' AS cek, a.order_ref LIKE 'websales:%' AS web, l.id IS NOT NULL AS luar, g.kode IS NOT NULL AS ganti
                FROM ao_control_daily a LEFT JOIN ganti g ON g.kode = a.sales_code AND g.t = a.date::date
                    LEFT JOIN (SELECT DISTINCT ON (sales_code, cust_code, principle, tanggal) * FROM kunjungan_luar_rute WHERE dibatalkan_pada IS NULL) l ON l.sales_code = a.sales_code AND l.cust_code = a.cust_code AND l.principle = a.principle AND l.tanggal = a.date
                WHERE a.sales_code = ANY(${daftar(kode)}) AND a.date BETWEEN ${tambahHari(dari, -JARAK_FAKTUR)} AND ${hariIni} AND a.checkin_at IS NOT NULL),
            a AS MATERIALIZED (SELECT * FROM a0 WHERE t >= ${dari}::date),
            f AS MATERIALIZED (SELECT DISTINCT e.number AS kode, o.customer_no AS no, k.toko, ${kunciPrincipal(sql`o.cabang`)} AS p, o.tanggal AS t FROM omzet_barang_hari o JOIN accurate_employee e ON e.id = o.salesman_id CROSS JOIN LATERAL ${KODE_TOKO(sql`o.customer_no`)} k
                WHERE e.number IN (SELECT DISTINCT kode FROM a) AND o.dpp > 0 AND o.tanggal BETWEEN ${dari}::date AND ${hariIni}::date),
            s AS MATERIALIZED (SELECT DISTINCT l.customer_no AS no, k.toko, ${kunciPrincipal(sql`b.principal`)} AS p, l.so_date AS t FROM principal_order_line l JOIN principal_order_batch b ON b.id = l.batch_id CROSS JOIN LATERAL ${KODE_TOKO(sql`l.customer_no`)} k WHERE l.so_date BETWEEN ${dari}::date AND ${hariIni}::date AND upper(l.so_status) NOT LIKE 'CANCEL%'),
            -- Kode dasar sama untuk semua divisi, jadi principalnya juga harus sama; kode lengkap sudah menunjuk satu divisi.
            jadi AS (SELECT DISTINCT a.id FROM a JOIN f ON f.kode = a.kode AND f.toko = a.toko AND (f.p = a.p OR f.no = a.toko) AND f.t BETWEEN a.t AND a.t + ${JARAK_FAKTUR}::int WHERE a.pesan),
            ada AS (SELECT DISTINCT a.id FROM a JOIN s ON s.toko = a.toko AND (s.p = a.p OR s.no = a.toko) AND s.t BETWEEN a.t AND a.t + ${JARAK_FAKTUR}::int WHERE a.pesan),
            mulai AS (SELECT kode, min(t) AS t FROM a WHERE NOT ganti GROUP BY 1),
            sepi AS (SELECT x.kode, count(*)::int AS n FROM (SELECT DISTINCT f.kode, f.no, f.t FROM f JOIN mulai m ON m.kode = f.kode AND f.t >= m.t
                EXCEPT SELECT DISTINCT f.kode, f.no, f.t FROM f JOIN a0 a ON a.kode = f.kode AND a.toko = f.toko AND a.t BETWEEN f.t - ${JARAK_FAKTUR}::int AND f.t) x GROUP BY 1)
        SELECT a.kode, to_char(a.t, 'YYYY-MM-DD') AS tanggal, to_char(min(m.t), 'YYYY-MM-DD') AS mulai, bool_or(a.ganti) AS ganti, count(*)::int AS datang, count(*) FILTER (WHERE a.luar)::int AS luar, count(*) FILTER (WHERE a.cek)::int AS cek,
            count(*) FILTER (WHERE a.pesan)::int AS pesan, count(*) FILTER (WHERE a.pesan AND (a.web OR ada.id IS NOT NULL OR jadi.id IS NOT NULL))::int AS ditemukan, count(jadi.id)::int AS difakturkan, coalesce(max(sepi.n), 0) AS sepi
        FROM a LEFT JOIN mulai m ON m.kode = a.kode LEFT JOIN jadi ON jadi.id = a.id LEFT JOIN ada ON ada.id = a.id LEFT JOIN sepi ON sepi.kode = a.kode GROUP BY a.kode, a.t`);
    type Hari = Omit<HariKunjungan, "kerja" | "terjadwal" | "perkiraan"> & { kode: string; tanggal: string; /** null = bulan ini baru penggantinya yang check-in. */ mulai: string | null; sepi: number };
    const per = new Map<string, Map<string, Hari>>();
    for (const r of rows as Hari[]) { const m = per.get(r.kode) ?? new Map<string, Hari>(); m.set(r.tanggal, r); per.set(r.kode, m); }
    if (per.size === 0) return new Map();
    const ganti = new Set(((await db.execute(sql`SELECT kode, to_char(t, 'YYYY-MM-DD') AS t FROM (${HARI_GANTI}) g WHERE t BETWEEN ${dari}::date AND ${hariIni}::date`)).rows as { kode: string; t: string }[]).map((g) => `${g.kode}|${g.t}`));
    return new Map([...per].map(([k, m]) => {
        const { mulai, sepi } = [...m.values()][0], hari: HariKunjungan[] = [];
        for (let t = dari; t <= hariIni; t = tambahHari(t, 1)) {
            const digantikan = ganti.has(`${k}|${t}`), h = m.get(t);
            if (!digantikan && (mulai === null || t < mulai)) continue;
            const r = rencana.untuk(k, t);
            hari.push({ datang: 0, luar: 0, cek: 0, pesan: 0, ditemukan: 0, difakturkan: 0, ...h, ganti: digantikan, kerja: hariKerja(t, ubahan, principleSales(k)), terjadwal: r.terjadwal, perkiraan: r.perkiraan });
        }
        return [k, jumlahKunjungan(hari, sepi)];
    }));
}

/**
 * KPI per Sales bulan `hariIni`; `kode` null = semua Sales. `ringkas` = tanpa corong kunjungan dan perubahan penugasan (keduanya null): Beranda dibuka semua Sales
 * bersamaan tiap pagi dan tidak menampilkannya, padahal itu bacaan termahal di sini (uji beban 24 Des 2026).
 */
export async function kinerjaSales(kode: string[] | null, hariIni: string, ringkas = false): Promise<Kinerja> {
    // `milik` menyaring di basis data: Beranda memanggil ini per Sales, dan tanpa saringan tiap panggilan menghitung omzet semua Sales sebulan (uji beban 24 Des 2026).
    const dari = awalBulan(hariIni), milik = (kolom: SQL) => kode === null ? sql`true` : sql`${kolom} = ANY(${daftar(kode)})`;
    const [y, m] = hariIni.split("-").map(Number), akhir = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), lewat = sql`o.tanggal < ${hariIni}::date`;
    const [orang, nyata, target, status, ubahan] = await Promise.all([
        db.execute(sql`SELECT DISTINCT ON (sp.sales_code) sp.sales_code AS "salesCode", sp.sales_name AS "salesName", sp.spv_name AS "spvName", coalesce(b.name, sp.principle, '') AS principle
            FROM sales_profile sp LEFT JOIN accurate_employee e ON e.number = sp.sales_code LEFT JOIN branch b ON b.id = e.branch_id WHERE ${milik(sql`sp.sales_code`)} ORDER BY sp.sales_code`),
        // AO = toko berbeda, EC = toko × tanggal; keduanya hanya faktur bernilai (DEFINISI_KPI).
        db.execute(sql`SELECT e.number AS kode, sum(o.dpp)::float8 AS value, (count(DISTINCT o.customer_no) FILTER (WHERE o.dpp > 0))::int AS ao,
                (count(DISTINCT (o.customer_no, o.tanggal)) FILTER (WHERE o.dpp > 0))::int AS ec, coalesce(sum(o.dpp) FILTER (WHERE ${lewat}), 0)::float8 AS value0,
                (count(DISTINCT o.customer_no) FILTER (WHERE o.dpp > 0 AND ${lewat}))::int AS ao0, (count(DISTINCT (o.customer_no, o.tanggal)) FILTER (WHERE o.dpp > 0 AND ${lewat}))::int AS ec0
            FROM omzet_barang_hari o JOIN accurate_employee e ON e.id = o.salesman_id WHERE o.tanggal BETWEEN ${dari}::date AND ${hariIni}::date AND ${milik(sql`e.number`)} GROUP BY 1`),
        // Target per Sales. AO/EC hanya bila targetnya satu principal: menjumlahkan toko lintas principal menghitung toko yang sama berkali-kali.
        // Tanpa target resmi = target JKS (owner 22 Des 2026: "samakan dengan target dari jks saja dulu"). sales_targets tidak diisi: tabel itu dasar insentif.
        db.execute(sql`WITH r AS (SELECT sales_code AS kode, sum(target_value)::float8 AS value, CASE WHEN count(*) = 1 THEN max(target_ao)::float8 END AS ao, CASE WHEN count(*) = 1 THEN max(target_ec)::float8 END AS ec
                FROM sales_targets WHERE period_year = ${y} AND period_month = ${m} AND ${milik(sql`sales_code`)} GROUP BY 1)
            SELECT *, false AS jks FROM r UNION ALL SELECT j.sales_code, sum(j.target_toko)::float8, NULL, NULL, true FROM jks_master j
                WHERE j.is_active AND j.target_toko > 0 AND ${milik(sql`j.sales_code`)} AND NOT EXISTS (SELECT 1 FROM r WHERE r.kode = j.sales_code) GROUP BY 1`),
        db.execute(sql`SELECT coalesce(to_char(max(tanggal), 'YYYY-MM-DD'), '') AS sampai, to_char(max(tanggal) FILTER (WHERE tanggal < ${hariIni}::date), 'YYYY-MM-DD') AS tuntas,
            to_char(max(dihitung_pada) FILTER (WHERE tanggal = ${hariIni}::date) AT TIME ZONE 'Asia/Makassar', 'HH24.MI') AS jam, coalesce(sum(tanpa_rincian), 0)::int AS tanpa FROM omzet_hari_status WHERE tanggal BETWEEN ${dari}::date AND ${hariIni}::date`),
        bacaKalender(dari, akhir),
    ]);
    type Angka = { kode: string } & Record<Kpi, number | null>;
    const n = new Map((nyata.rows as (Angka & Record<`${Kpi}0`, number>)[]).map((r) => [r.kode, r])), t = new Map((target.rows as (Angka & { jks: boolean })[]).map((r) => [r.kode, r]));
    const s = status.rows[0] as { sampai: string; tuntas: string | null; jam: string | null; tanpa: number }, sampai = s.sampai || dari;
    const berjalan = (p?: string) => (s.tuntas ? progresBulan(s.tuntas, ubahan, p) : { lewat: 0, total: progresBulan(hariIni, ubahan, p).total });
    const rows = orang.rows as { salesCode: string; salesName: string; spvName: string | null; principle: string }[];
    const prin = new Map(rows.map((r) => [r.salesCode, r.principle]));
    const semua = rows.map((r) => r.salesCode), rencana = ringkas ? null : await bacaRencana(semua, dari, hariIni);
    const kunjungan = rencana ? await kunjunganBulan(semua, dari, hariIni, ubahan, (k) => prin.get(k) ?? "", rencana) : new Map<string, Kunjungan>();
    const orangnya = rows.map((r): BarisKinerja => {
        const hari = berjalan(r.principle);
        const a = n.get(r.salesCode), b = t.get(r.salesCode);
        const isi = <T,>(f: (k: Kpi) => T) => ({ value: f("value"), ao: f("ao"), ec: f("ec") });
        const nilai = isi((k) => a?.[k] ?? 0), tuntas = isi((k) => a?.[`${k}0`] ?? 0), tg = isi((k) => (b?.[k] ? b[k] : null)), l = isi((k) => laju(tuntas[k], tg[k], hari.lewat, hari.total));
        return { ...r, nyata: nilai, nyataTuntas: tuntas, target: tg, targetJks: b?.jks === true, laju: l, status: isi((k) => statusLaju(l[k])), diagnosis: diagnosis(l), kunjungan: kunjungan.get(r.salesCode) ?? null, hari,
            perubahan: rencana && perubahanPenugasan([...rencana.tercatat(r.salesCode), rencana.untuk(r.salesCode, hariIni)]) };
    }), tampil = (r: BarisKinerja) => r.nyata.value !== 0 || r.target.value !== null || r.kunjungan !== null || kode?.length === 1;
    return { baris: orangnya.filter(tampil), diam: orangnya.filter((r) => !tampil(r)), sampai, jam: s.jam, tuntas: s.tuntas, hari: berjalan(), fakturTanpaRincian: s.tanpa, ubahan };
}

// ── Pola beli toko ───────────────────────────────────────────────────────────
const HARI_POLA = 180;
/** Pencari pola beli per kode toko rute untuk satu principal (cache omzet 6 bulan). null = toko tanpa pelanggan cabang. */
export async function polaToko(kode: string[], principle: string, hariIni: string): Promise<(c: string) => PolaBeli | null> {
    const cari = await pelangganCabang(kode, principle), nomor = [...new Set(kode.flatMap((c) => cari(c)?.customerNo ?? []))];
    const per = new Map<string, HariBeli[]>();
    if (nomor.length) {
        const r = await db.execute(sql`SELECT customer_no AS no, to_char(tanggal, 'YYYY-MM-DD') AS tanggal, sum(dpp)::float8 AS dpp FROM omzet_barang_hari
            WHERE customer_no = ANY(${daftar(nomor)}) AND tanggal >= ${tambahHari(hariIni, -HARI_POLA)}::date GROUP BY 1, 2 ORDER BY 1, 2`);
        for (const x of r.rows as (HariBeli & { no: string })[]) { const a = per.get(x.no); if (a) a.push(x); else per.set(x.no, [x]); }
    }
    return (c) => { const p = cari(c); return p ? polaBeli(per.get(p.customerNo) ?? [], hariIni) : null; };
}

export type BarisFrekuensi = UsulanFrekuensi & { custCode: string; custName: string; principle: string; kali: number; terakhir: string | null; putusan: string | null };
export type Rincian = { temuan: Temuan[]; frekuensi: BarisFrekuensi[]; bukti: Bukti; tokoPerhatian: { custCode: string; custName: string; sebab: string }[] };
/** Bukti dan usulan satu Sales. `rataTim` = rata-rata Value Sales lain di principal yang sama. */
export async function rincianSales(b: BarisKinerja, rataTim: number | null, hariIni: string, tanpaRincian: number): Promise<Rincian> {
    const dari = awalBulan(hariIni), kode = b.salesCode;
    const jks = (await db.execute(sql`SELECT cust_code AS kode, max(cust_name) AS nama, principle, max(visit_frequency)::int AS frekuensi FROM jks_master WHERE is_active AND sales_code = ${kode} GROUP BY 1, 3`))
        .rows as { kode: string; nama: string; principle: string; frekuensi: number }[];
    const principal = [...new Set(jks.map((j) => j.principle))];
    const [pola, nota, besar, alasan, retur, putusan, faktur] = await Promise.all([
        Promise.all(principal.map(async (p) => [p, await polaToko(jks.filter((j) => j.principle === p).map((j) => j.kode), p, hariIni)] as const)).then((x) => new Map(x)),
        Promise.all(principal.map(async (p) => [p, await ringkasNotaRute(jks.filter((j) => j.principle === p).map((j) => j.kode), p, hariIni)] as const)).then((x) => new Map(x)),
        db.execute(sql`WITH x AS (SELECT o.customer_no, sum(o.dpp) AS v FROM omzet_barang_hari o JOIN accurate_employee e ON e.id = o.salesman_id
                WHERE e.number = ${kode} AND o.tanggal BETWEEN ${dari}::date AND ${hariIni}::date GROUP BY 1 HAVING sum(o.dpp) > 0)
            SELECT (SELECT sum(v) FROM (SELECT v FROM x ORDER BY v DESC LIMIT 3) t)::float8 / nullif((SELECT sum(v) FROM x), 0)::float8 AS bagian`),
        db.execute(sql`SELECT coalesce(max(r.label), a.no_order_reason_code) AS label, count(DISTINCT a.id)::int AS jumlah FROM ao_control_daily a LEFT JOIN no_order_reason r ON r.reason_code = a.no_order_reason_code
            WHERE a.sales_code = ${kode} AND a.date >= ${dari} AND a.status = 'not_order' AND a.tujuan IS NULL AND a.no_order_reason_code IS NOT NULL GROUP BY a.no_order_reason_code ORDER BY 2 DESC LIMIT 1`),
        // Retur pelanggan yang difakturkan Sales ini bulan ini (sales_return tidak menyimpan salesman di kolomnya). Retur bonus (RSJ) tidak dihitung, sama dengan Rekonsiliasi KPI.
        // Divisi returnya wajib sama dengan divisi faktur Sales ini: retur divisi lain atas kode toko yang sama tidak ikut terbaca.
        db.execute(sql`SELECT sum(r.total_amount)::float8 AS n FROM sales_return r WHERE r.number NOT LIKE 'RSJ%' AND r.trans_date LIKE ${`%/${dari.slice(5, 7)}/${dari.slice(0, 4)}`} AND (r.customer_no, ${divisiRetur(sql`r.number`)}) IN
            (SELECT o.customer_no, ${kunciPrincipal(sql`o.cabang`)} FROM omzet_barang_hari o JOIN accurate_employee e ON e.id = o.salesman_id WHERE e.number = ${kode} AND o.tanggal BETWEEN ${dari}::date AND ${hariIni}::date)`),
        db.execute(sql`SELECT cust_code AS kode, principle, putusan FROM usulan_frekuensi WHERE sales_code = ${kode} AND periode = ${dari.slice(0, 7)}`),
        db.execute(sql`SELECT sum(s.total_amount)::float8 AS n FROM sales_invoice s JOIN accurate_employee e ON e.id = s.salesman_id WHERE e.number = ${kode} AND s.number LIKE 'INV%' AND s.trans_date = ANY(${hariTeks(dari, hariIni)})`),
    ]);
    const sudah = new Map((putusan.rows as { kode: string; principle: string; putusan: string }[]).map((x) => [`${x.kode}|${x.principle}`, x.putusan]));
    const toko = jks.map((j) => ({ ...j, pola: pola.get(j.principle)!(j.kode), lewat: nota.get(j.principle)!(j.kode)?.lewatTempo ?? 0, nota: nota.get(j.principle)!(j.kode)?.jumlah ?? 0 }));
    const bukti: Bukti = { konsentrasi: (besar.rows[0] as { bagian: number | null }).bagian, tokoAktif: b.nyata.ao, tokoRepeat: toko.filter((x) => x.pola?.repeat).length, tokoTurun: toko.filter((x) => x.pola?.turun).length,
        tokoLewatTempo: toko.filter((x) => x.lewat > 0).length, tokoJks: toko.length, tokoJksBelumBeli: toko.filter((x) => !x.pola?.terakhir || x.pola.terakhir < dari).length,
        kunjungan: b.kunjungan ?? jumlahKunjungan([]), alasanTeratas: (alasan.rows[0] as Bukti["alasanTeratas"]) ?? null,
        retur: (retur.rows[0] as { n: number | null }).n, nilaiFaktur: (faktur.rows[0] as { n: number | null }).n, value: b.nyata.value, rataTim, fakturTanpaRincian: tanpaRincian };
    const frekuensi = toko.flatMap((x): BarisFrekuensi[] => {
        const u = x.pola && usulanFrekuensi(x.frekuensi, x.pola, x.nota > 0);
        return u ? [{ ...u, custCode: x.kode, custName: x.nama, principle: x.principle, kali: x.pola!.kali, terakhir: x.pola!.terakhir, putusan: sudah.get(`${x.kode}|${x.principle}`) ?? null }] : [];
    }).sort((a, z) => Number(a.putusan !== null) - Number(z.putusan !== null) || Math.abs(z.usulan - z.sekarang) - Math.abs(a.usulan - a.sekarang) || z.kali - a.kali);
    const tokoPerhatian = toko.filter((x) => x.pola?.turun || x.pola?.repeat).sort((a, z) => (z.pola!.turun ?? 0) - (a.pola!.turun ?? 0) || z.pola!.rata - a.pola!.rata).slice(0, 10)
        .map((x) => ({ custCode: x.kode, custName: x.nama, sebab: x.pola!.turun ? `Pembelian turun ${x.pola!.turun}%` : `Biasanya beli tiap ${Math.round(x.pola!.interval!)} hari, sudah ${x.pola!.hariSejak} hari` }));
    return { temuan: periksaBukti(bukti), frekuensi, bukti, tokoPerhatian };
}

/** SPV memutus usulan frekuensi. Bukti dihitung ulang di server; JKS sendiri diubah Admin lewat Kontrol JKS. */
export async function putuskanFrekuensi(d: { salesCode: string; custCode: string; principle: string; putusan: string; catatan: string; oleh: string; hariIni: string }): Promise<{ galat: GalatOrder } | { id: string }> {
    const tolak = (status: number, kode: string, error: string) => ({ galat: { status, kode, error } });
    if (d.putusan !== "disetujui" && d.putusan !== "ditolak") return tolak(400, "PUTUSAN_TIDAK_VALID", "Pilih setujui atau tolak.");
    if (d.putusan === "ditolak" && d.catatan.trim().length < 5) return tolak(400, "ALASAN_KOSONG", "Tulis alasan penolakan (minimal 5 huruf).");
    const [j] = (await db.execute(sql`SELECT cust_name AS nama, visit_frequency AS frekuensi FROM jks_master WHERE is_active AND sales_code = ${d.salesCode} AND cust_code = ${d.custCode} AND principle = ${d.principle} LIMIT 1`)).rows as { nama: string; frekuensi: number }[];
    const [pola, nota] = await Promise.all([polaToko([d.custCode], d.principle, d.hariIni), ringkasNotaRute([d.custCode], d.principle, d.hariIni)]);
    const p = pola(d.custCode), u = j && p && usulanFrekuensi(j.frekuensi, p, (nota(d.custCode)?.jumlah ?? 0) > 0);
    if (!u || u.jenis === "evaluasi") return tolak(409, "USULAN_BERUBAH", "Usulan ini sudah tidak berlaku. Muat ulang daftar.");
    const r = await db.execute(sql`INSERT INTO usulan_frekuensi (id, sales_code, cust_code, cust_name, principle, periode, sekarang, usulan, bukti, putusan, catatan, diputus_oleh)
        VALUES (${randomUUID()}, ${d.salesCode}, ${d.custCode}, ${j.nama}, ${d.principle}, ${d.hariIni.slice(0, 7)}, ${u.sekarang}, ${u.usulan}, ${JSON.stringify({ kalimat: u.kalimat, interval: p!.interval, kali: p!.kali, terakhir: p!.terakhir })}::jsonb,
            ${d.putusan}, ${d.catatan.trim().slice(0, 300) || null}, ${d.oleh}) ON CONFLICT ON CONSTRAINT usulan_frekuensi_unik DO NOTHING RETURNING id`);
    return r.rows.length ? { id: (r.rows[0] as { id: string }).id } : tolak(409, "SUDAH_DIPUTUS", "Usulan ini sudah diputus bulan ini.");
}
