/*
 * Tujuan: Pembaca kerja harian Sales untuk SuPer AI: kunjungan, order, dan tagihan dari ao_control_daily dalam cakupan akun, dengan jadwal yang berlaku pada harinya.
 * Caller: ./keahlian (KERJA.kegiatan, dan rute untuk akun tanpa rute sendiri). Dependensi: ./hasil, ./kegiatan, lib/kpi/rencana-db (jadwal per hari), lib/kpi-sales-db (kalender kerja).
 * Main Functions: kerjaKegiatan. Side Effects: SELECT saja. Uji: ./super-ai-pg.test.ts.
 * Efisiensi: satu bacaan ao_control_daily lewat indeks tanggal (paling banyak MAKS_HARI hari), dikelompokkan di Postgres, jadi yang dikirim ke server beberapa baris per Sales, bukan per toko.
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { bolehMenugaskan } from "@/lib/form-kontrol/scope";
import { todayWita } from "@/lib/insentif-payment-date";
import { hariKerja } from "@/lib/kalender-kerja";
import { bacaRencana } from "@/lib/kpi/rencana-db";
import { bacaKalender } from "@/lib/kpi-sales-db";
import { MENIT_SINGKAT } from "@/lib/supervisor-review/kontrol";
import { rapikan } from "./aturan";
import { TANPA_SALES, h, langsung, lingkup, type Hasil, type Konteks } from "./hasil";
import { fokusTanya, rentangTanya, susunKegiatan, type HariJadwal, type Kelompok, type Orang } from "./kegiatan";
import { kosakata } from "./panduan";

const milik = (kolom: string, kode: readonly string[] | null) => (kode === null ? sql`true` : sql`${sql.raw(kolom)} = ANY(${sql.param([...kode])}::text[])`);

/** Satu toko satu kunjungan: baris beberapa principal digabung, sama dengan Supervisor Review. */
async function bacaKunjungan(kode: readonly string[] | null, hari: readonly string[]): Promise<Kelompok[]> {
    return (await db.execute(sql`WITH v AS (
            SELECT a.date AS tanggal, a.sales_code AS kode, bool_or(l.id IS NOT NULL) AS luar, bool_or(a.status IN ('ordered', 'active')) AS pesan, bool_or(a.status = 'not_order' AND a.tujuan IS NULL) AS tidak,
                min(a.no_order_reason_code) FILTER (WHERE a.status = 'not_order') AS alasan, coalesce(bool_or(a.tagih_status = 'tertagih'), false) AS tertagih, coalesce(sum(a.tagih_nominal), 0)::float8 AS nominal,
                min(a.tagih_alasan) FILTER (WHERE a.tagih_status = 'tidak_tertagih') AS tagih, bool_and(a.checkout_at IS NOT NULL) AS selesai, max(a.checkout_at) - min(a.checkin_at) < make_interval(mins => ${MENIT_SINGKAT}::int) AS singkat
            FROM ao_control_daily a LEFT JOIN kunjungan_luar_rute l ON l.sales_code = a.sales_code AND l.cust_code = a.cust_code AND l.principle = a.principle AND l.tanggal = a.date AND l.dibatalkan_pada IS NULL
            WHERE a.date = ANY(${sql.param([...hari])}::text[]) AND a.checkin_at IS NOT NULL AND ${milik("a.sales_code", kode)} GROUP BY a.date, a.sales_code, a.cust_code)
        SELECT tanggal, kode, CASE WHEN tidak AND NOT pesan THEN coalesce(alasan, '') END AS alasan, CASE WHEN NOT tertagih THEN tagih END AS tagih, count(*)::int AS n, count(*) FILTER (WHERE luar)::int AS luar, count(*) FILTER (WHERE pesan)::int AS pesan,
            count(*) FILTER (WHERE tidak AND NOT pesan)::int AS tidak, count(*) FILTER (WHERE selesai)::int AS selesai, count(*) FILTER (WHERE selesai AND singkat)::int AS singkat, count(*) FILTER (WHERE selesai AND singkat AND pesan)::int AS "singkatPesan",
            count(*) FILTER (WHERE tertagih)::int AS tertagih, sum(nominal)::float8 AS nominal FROM v GROUP BY 1, 2, 3, 4`)).rows as Kelompok[];
}
/**
 * Hari yang jadwalnya diganti sesudah jam kerja mulai (08.00 WITA): rencana malam itu mencatat jadwal barunya, bukan yang dipegang Sales.
 * updated_at tersimpan UTC, jadi tanggal UTC-nya memang berganti pukul 08.00 WITA.
 * ponytail: dibaca dari waktu ubah terakhir JKS (impor menyentuh semua barisnya), jadi impor yang ditimpa impor berikutnya tidak terlihat; jalan naik = catat waktu impor per tanggal.
 */
async function hariDiganti(kode: readonly string[] | null): Promise<Set<string>> {
    const { rows } = await db.execute(sql`SELECT to_char(updated_at, 'YYYY-MM-DD') AS tanggal, count(*)::int AS n, (sum(count(*)) OVER ())::int AS total FROM jks_master WHERE is_active AND ${milik("sales_code", kode)} GROUP BY 1`);
    return new Set((rows as { tanggal: string; n: number; total: number }[]).filter((r) => r.n > r.total * 0.2).map((r) => r.tanggal));
}

export async function kerjaKegiatan(k: Konteks): Promise<Hasil> {
    const s = await lingkup(k.akun), hariIni = todayWita(k.kini), tim = bolehMenugaskan(s), kode = tim ? s.allowedSalesCodes : s.salesCode ? [s.salesCode] : [];
    if (kode?.length === 0) return h([TANPA_SALES], { status: "tidak_tahu" });
    const { hari, terpotong } = rentangTanya(k.tanya, hariIni), semua = (await db.execute(sql`SELECT sales_code AS kode, sales_name AS nama, spv_name AS spv, principle FROM sales_profile WHERE ${milik("sales_code", kode)} ORDER BY 1`)).rows as (Orang & { principle: string })[];
    // Nama Sales atau SPV di pertanyaan mempersempit jawabannya; kata umum ("sales", "hari") bukan nama.
    const n = ` ${rapikan(k.tanya)} `, punyaNama = (nama: string | null) => rapikan(nama ?? "").split(" ").some((x) => x.length >= 4 && !kosakata.has(x) && n.includes(` ${x} `));
    const orangnya = tim ? semua.filter((o) => n.includes(` ${rapikan(o.kode)} `) || punyaNama(o.nama)) : [], timnya = tim && !orangnya.length ? semua.filter((o) => punyaNama(o.spv)) : [], disebut = orangnya.length ? orangnya : timnya, orang = disebut.length ? disebut : semua, kodenya = orang.map((o) => o.kode);
    const sebut = orangnya.length ? (orangnya.length <= 3 ? orangnya.map((o) => `${o.nama}, ${o.kode}`).join("; ") : `${orangnya.length} Sales`) : timnya.length ? `tim ${[...new Set(timnya.map((o) => o.spv))].join(" dan ")}` : "";
    const [kelompok, rencana, kalender, diganti] = await Promise.all([bacaKunjungan(kode === null && !disebut.length ? null : kodenya, hari), bacaRencana(kodenya, hari[0], hariIni), bacaKalender(hari[0], hari.at(-1)!), hariDiganti(kode)]);
    const jadwal = hari.map((t): HariJadwal => ({ tanggal: t, sah: !diganti.has(t) && !orang.some((o) => rencana.untuk(o.kode, t).perkiraan), terjadwal: new Map(orang.map((o) => [o.kode, hariKerja(t, kalender, o.principle) ? rencana.untuk(o.kode, t).terjadwal : 0])) }));
    const jam = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Makassar" }).format(k.kini);
    return h([], { izin: ["form_kontrol.view"], cakupan: kode === null && !disebut.length ? ["*"] : kodenya, sumber: [langsung("Catatan kunjungan Sales", k.kini)],
        tautan: tim ? [{ label: "Buka Form Kontrol", href: "/form-kontrol" }, ...(k.akun.izin.has("supervisor_review.view") ? [{ label: "Buka Supervisor Review", href: "/supervisor-review" }] : [])] : [{ label: "Buka Form Kontrol", href: "/form-kontrol" }],
        ...susunKegiatan({ hari: jadwal, hariIni, jam, orang, kelompok, tim, sebut, fokus: fokusTanya(k.tanya), terpotong }) });
}
