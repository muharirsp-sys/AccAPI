/*
 * Tujuan: Bacaan KPI Sales (owner 22 Des 2026; Q1163–Q1169): Value/AO/EC bulan berjalan dari omzet_barang_hari dibanding target dan kalender kerja, tiga rasio
 *   kunjungan yang dipisah, bukti diagnosis, usulan frekuensi, dan ubahan kalender. Tidak dipakai hitungan insentif.
 * Caller: app/api/form-kontrol/{kinerja,beranda}/route.ts, lib/form-kontrol/beranda-sales.ts. Dependensi: lib/db, ./kpi-sales, ./kalender-kerja, form-kontrol/pola-beli.
 * Main Functions: bacaKalender, tambahKalender, kinerjaSales, rincianSales, polaToko, putuskanFrekuensi.
 * Side Effects: INSERT kalender_kerja / usulan_frekuensi. Selain itu hanya SELECT. Tidak memanggil Accurate.
 * ponytail: omzet dihitung jadwal malam, jadi angkanya sampai kemarin; nilai "sampai" selalu ikut dikirim.
 */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { hariKerja, progresBulan, type UbahanKalender } from "./kalender-kerja";
import { diagnosis, laju, periksaBukti, statusLaju, type Bukti, type Kpi, type Kunjungan, type Status, type Temuan } from "./kpi-sales";
import { polaBeli, usulanFrekuensi, type HariBeli, type PolaBeli, type UsulanFrekuensi } from "./form-kontrol/pola-beli";
import { tambahHari } from "./form-kontrol/saran-stok";
import { terjadwalPada } from "./form-kontrol/constants";
import { pelangganCabang } from "./form-kontrol/db";
import { ringkasNotaRute } from "./form-kontrol/nota-db";
import type { GalatOrder } from "./order-cabang";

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
export type BarisKinerja = { salesCode: string; salesName: string; spvName: string | null; principle: string; nyata: Record<Kpi, number>; target: Record<Kpi, number | null>;
    /** Target resmi bulan ini belum diunggah: Value memakai jumlah target toko di JKS aktif. JKS tidak punya target AO/EC. */
    targetJks: boolean;
    laju: Record<Kpi, number | null>; status: Record<Kpi, Status>; diagnosis: ReturnType<typeof diagnosis>; kunjungan: Kunjungan | null };
export type Kinerja = { baris: BarisKinerja[]; sampai: string; hari: { lewat: number; total: number }; fakturTanpaRincian: number; ubahan: UbahanKalender[] };

/** Kunjungan terjadwal dihitung sejak check-in PERTAMA Sales di bulan itu; Sales yang belum memakai layar kunjungan = null, bukan 0%. */
async function kunjunganBulan(kode: readonly string[], dari: string, hariIni: string, ubahan: UbahanKalender[], principleSales: (k: string) => string): Promise<Map<string, Kunjungan>> {
    const r = (await db.execute(sql`SELECT a.sales_code AS kode, min(a.date) AS mulai, count(*) FILTER (WHERE a.checkin_at IS NOT NULL)::int AS terlaksana,
            count(*) FILTER (WHERE a.checkin_at IS NOT NULL AND a.status IN ('ordered', 'active'))::int AS "menghasilkanOrder",
            count(*) FILTER (WHERE a.checkin_at IS NOT NULL AND a.status IN ('ordered', 'active') AND EXISTS (SELECT 1 FROM omzet_barang_hari o JOIN accurate_employee e ON e.id = o.salesman_id
                WHERE e.number = a.sales_code AND o.dpp > 0 AND o.tanggal BETWEEN a.date::date AND a.date::date + 7 AND (o.customer_no = a.cust_code OR o.customer_no LIKE a.cust_code || '-%')))::int AS difakturkan
        FROM ao_control_daily a WHERE a.sales_code = ANY(${daftar(kode)}) AND a.date BETWEEN ${dari} AND ${hariIni} AND a.checkin_at IS NOT NULL GROUP BY 1`)).rows as (Kunjungan & { kode: string; mulai: string })[];
    if (r.length === 0) return new Map();
    // ponytail: jadwal memakai JKS yang aktif sekarang; perpindahan jadwal di tengah bulan tidak direkonstruksi.
    const jks = (await db.execute(sql`SELECT sales_code AS kode, hari_kunjungan AS hari, minggu_pattern AS pola, count(*)::int AS n FROM jks_master WHERE is_active AND sales_code = ANY(${daftar(r.map((x) => x.kode))}) GROUP BY 1, 2, 3`))
        .rows as { kode: string; hari: string | null; pola: string; n: number }[];
    return new Map(r.map((x) => {
        let terjadwal = 0;
        for (let t = x.mulai; t <= hariIni; t = tambahHari(t, 1)) if (hariKerja(t, ubahan, principleSales(x.kode))) {
            const cocok = terjadwalPada(t);
            for (const j of jks) if (j.kode === x.kode && cocok({ hariKunjungan: j.hari, mingguPattern: j.pola })) terjadwal += j.n;
        }
        return [x.kode, { terjadwal, terlaksana: x.terlaksana, menghasilkanOrder: x.menghasilkanOrder, difakturkan: x.difakturkan }];
    }));
}

/** KPI per Sales bulan `hariIni`; `kode` null = semua Sales. */
export async function kinerjaSales(kode: string[] | null, hariIni: string): Promise<Kinerja> {
    const dari = awalBulan(hariIni), saring = kode === null ? sql`true` : sql`sp.sales_code = ANY(${daftar(kode)})`;
    const [y, m] = hariIni.split("-").map(Number), akhir = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const [orang, nyata, target, status, ubahan] = await Promise.all([
        db.execute(sql`SELECT DISTINCT ON (sp.sales_code) sp.sales_code AS "salesCode", sp.sales_name AS "salesName", sp.spv_name AS "spvName", coalesce(b.name, sp.principle, '') AS principle
            FROM sales_profile sp LEFT JOIN accurate_employee e ON e.number = sp.sales_code LEFT JOIN branch b ON b.id = e.branch_id WHERE ${saring} ORDER BY sp.sales_code`),
        // AO = toko berbeda, EC = toko × tanggal; keduanya hanya faktur bernilai (DEFINISI_KPI).
        db.execute(sql`SELECT e.number AS kode, sum(o.dpp)::float8 AS value, (count(DISTINCT o.customer_no) FILTER (WHERE o.dpp > 0))::int AS ao,
                (count(DISTINCT (o.customer_no, o.tanggal)) FILTER (WHERE o.dpp > 0))::int AS ec
            FROM omzet_barang_hari o JOIN accurate_employee e ON e.id = o.salesman_id WHERE o.tanggal BETWEEN ${dari}::date AND ${hariIni}::date GROUP BY 1`),
        // Target per Sales. AO/EC hanya bila targetnya satu principal: menjumlahkan toko lintas principal menghitung toko yang sama berkali-kali.
        // Tanpa target resmi = target JKS (owner 22 Des 2026: "samakan dengan target dari jks saja dulu"). sales_targets tidak diisi: tabel itu dasar insentif.
        db.execute(sql`WITH r AS (SELECT sales_code AS kode, sum(target_value)::float8 AS value, CASE WHEN count(*) = 1 THEN max(target_ao)::float8 END AS ao, CASE WHEN count(*) = 1 THEN max(target_ec)::float8 END AS ec
                FROM sales_targets WHERE period_year = ${y} AND period_month = ${m} GROUP BY 1)
            SELECT *, false AS jks FROM r UNION ALL SELECT j.sales_code, sum(j.target_toko)::float8, NULL, NULL, true FROM jks_master j
                WHERE j.is_active AND j.target_toko > 0 AND NOT EXISTS (SELECT 1 FROM r WHERE r.kode = j.sales_code) GROUP BY 1`),
        db.execute(sql`SELECT coalesce(to_char(max(tanggal), 'YYYY-MM-DD'), '') AS sampai, coalesce(sum(tanpa_rincian), 0)::int AS tanpa FROM omzet_hari_status WHERE tanggal BETWEEN ${dari}::date AND ${hariIni}::date`),
        bacaKalender(dari, akhir),
    ]);
    type Angka = { kode: string } & Record<Kpi, number | null>;
    const n = new Map((nyata.rows as Angka[]).map((r) => [r.kode, r])), t = new Map((target.rows as (Angka & { jks: boolean })[]).map((r) => [r.kode, r]));
    const s = status.rows[0] as { sampai: string; tanpa: number }, sampai = s.sampai || dari;
    const rows = orang.rows as { salesCode: string; salesName: string; spvName: string | null; principle: string }[];
    const prin = new Map(rows.map((r) => [r.salesCode, r.principle]));
    const kunjungan = await kunjunganBulan(rows.map((r) => r.salesCode), dari, hariIni, ubahan, (k) => prin.get(k) ?? "");
    const baris = rows.map((r): BarisKinerja => {
        const hari = s.sampai ? progresBulan(sampai, ubahan, r.principle) : { lewat: 0, total: 0 };
        const a = n.get(r.salesCode), b = t.get(r.salesCode);
        const isi = <T,>(f: (k: Kpi) => T) => ({ value: f("value"), ao: f("ao"), ec: f("ec") });
        const nilai = isi((k) => a?.[k] ?? 0), tg = isi((k) => (b?.[k] ? b[k] : null)), l = isi((k) => laju(nilai[k], tg[k], hari.lewat, hari.total));
        return { ...r, nyata: nilai, target: tg, targetJks: b?.jks === true, laju: l, status: isi((k) => statusLaju(l[k])), diagnosis: diagnosis(l), kunjungan: kunjungan.get(r.salesCode) ?? null };
    }).filter((r) => r.nyata.value !== 0 || r.target.value !== null || r.kunjungan !== null || kode?.length === 1);
    return { baris, sampai, hari: s.sampai ? progresBulan(sampai, ubahan) : { lewat: 0, total: progresBulan(hariIni, ubahan).total }, fakturTanpaRincian: s.tanpa, ubahan };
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
    const [pola, nota, besar, alasan, retur, putusan] = await Promise.all([
        Promise.all(principal.map(async (p) => [p, await polaToko(jks.filter((j) => j.principle === p).map((j) => j.kode), p, hariIni)] as const)).then((x) => new Map(x)),
        Promise.all(principal.map(async (p) => [p, await ringkasNotaRute(jks.filter((j) => j.principle === p).map((j) => j.kode), p, hariIni)] as const)).then((x) => new Map(x)),
        db.execute(sql`WITH x AS (SELECT o.customer_no, sum(o.dpp) AS v FROM omzet_barang_hari o JOIN accurate_employee e ON e.id = o.salesman_id
                WHERE e.number = ${kode} AND o.tanggal BETWEEN ${dari}::date AND ${hariIni}::date GROUP BY 1 HAVING sum(o.dpp) > 0)
            SELECT (SELECT sum(v) FROM (SELECT v FROM x ORDER BY v DESC LIMIT 3) t)::float8 / nullif((SELECT sum(v) FROM x), 0)::float8 AS bagian`),
        db.execute(sql`SELECT coalesce(max(r.label), a.no_order_reason_code) AS label, count(DISTINCT a.id)::int AS jumlah FROM ao_control_daily a LEFT JOIN no_order_reason r ON r.reason_code = a.no_order_reason_code
            WHERE a.sales_code = ${kode} AND a.date >= ${dari} AND a.status = 'not_order' AND a.tujuan IS NULL AND a.no_order_reason_code IS NOT NULL GROUP BY a.no_order_reason_code ORDER BY 2 DESC LIMIT 1`),
        // Retur pelanggan yang difakturkan Sales ini bulan ini (sales_return tidak menyimpan salesman di kolomnya).
        db.execute(sql`SELECT sum(r.total_amount)::float8 AS n FROM sales_return r WHERE r.trans_date LIKE ${`%/${dari.slice(5, 7)}/${dari.slice(0, 4)}`} AND r.customer_no IN
            (SELECT o.customer_no FROM omzet_barang_hari o JOIN accurate_employee e ON e.id = o.salesman_id WHERE e.number = ${kode} AND o.tanggal BETWEEN ${dari}::date AND ${hariIni}::date)`),
        db.execute(sql`SELECT cust_code AS kode, principle, putusan FROM usulan_frekuensi WHERE sales_code = ${kode} AND periode = ${dari.slice(0, 7)}`),
    ]);
    const sudah = new Map((putusan.rows as { kode: string; principle: string; putusan: string }[]).map((x) => [`${x.kode}|${x.principle}`, x.putusan]));
    const toko = jks.map((j) => ({ ...j, pola: pola.get(j.principle)!(j.kode), lewat: nota.get(j.principle)!(j.kode)?.lewatTempo ?? 0, nota: nota.get(j.principle)!(j.kode)?.jumlah ?? 0 }));
    const bukti: Bukti = { konsentrasi: (besar.rows[0] as { bagian: number | null }).bagian, tokoAktif: b.nyata.ao, tokoRepeat: toko.filter((x) => x.pola?.repeat).length, tokoTurun: toko.filter((x) => x.pola?.turun).length,
        tokoLewatTempo: toko.filter((x) => x.lewat > 0).length, tokoJks: toko.length, tokoJksBelumBeli: toko.filter((x) => !x.pola?.terakhir || x.pola.terakhir < dari).length,
        kunjungan: b.kunjungan ?? { terjadwal: 0, terlaksana: 0, menghasilkanOrder: 0, difakturkan: 0 }, alasanTeratas: (alasan.rows[0] as Bukti["alasanTeratas"]) ?? null,
        retur: (retur.rows[0] as { n: number | null }).n, value: b.nyata.value, rataTim, fakturTanpaRincian: tanpaRincian };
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
