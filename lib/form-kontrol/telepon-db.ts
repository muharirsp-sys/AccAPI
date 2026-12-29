/*
 * Tujuan: Nomor telepon toko (owner 29 Des 2026; 0096): nomor yang berlaku, jawaban Sales saat kunjungan, dan daftar untuk kantor. Nomor lama diambil dari pelanggan Accurate.
 * Caller: app/api/form-kontrol/{visit,telepon}/route.ts, ./tulis.ts (hasil kunjungan menunggu jawaban ini), ./susulan-db.ts. Uji: ./stok-pg.test.ts.
 * Dependensi: ./telepon (murni), ./db (galatBukanRute, pelangganCabang), ./luring, tabel toko_telepon, sales_profile, customer, jks_master.
 * Main Functions: teleponToko, tulisTelepon, daftarTelepon. Side Effects: INSERT toko_telepon. Tidak menulis Accurate. Nomor tidak ditulis ke log maupun jejak audit.
 */
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { aoControlDaily, tokoTelepon } from "@/db/schema";
import { db } from "@/lib/db";
import type { GalatOrder } from "@/lib/order-cabang";
import { galatBukanRute, pelangganCabang } from "./db";
import { jamSusulan, waktuLuring } from "./luring";
import { ALASAN_TELEPON, kodeToko, periksaNomor, type TeleponToko } from "./telepon";
import type { KonteksTulis } from "./tulis";

/** Nomor yang berlaku per toko: baris terakhir yang bernomor. Nomor HP Sales sendiri (bisa masuk lewat kiriman tertunda) tidak dihitung, jadi tokonya ditanya lagi. */
const BERLAKU = sql`(SELECT DISTINCT ON (kode_toko) kode_toko, nomor, oleh_nama, pada FROM toko_telepon t
    WHERE nomor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sales_profile s WHERE s.no_hp = t.nomor) ORDER BY kode_toko, pada DESC)`;

type Kunjungan = { salesCode: string; custCode: string; principle: string; date: string };
export async function teleponToko(k: Kunjungan): Promise<TeleponToko> {
    const kode = kodeToko(k.custCode);
    const [r] = (await db.execute(sql`SELECT (SELECT b.nomor FROM ${BERLAKU} b WHERE b.kode_toko = ${kode}) AS nomor,
        (SELECT alasan FROM toko_telepon WHERE kode_toko = ${kode} AND status = 'belum' AND sales_code = ${k.salesCode} AND tanggal = ${k.date}::date ORDER BY pada DESC LIMIT 1) AS belum`)).rows as { nomor: string | null; belum: string | null }[];
    if (r.nomor) return { nomor: r.nomor, asal: "kunjungan", sudah: true, belum: null };
    const no = (await pelangganCabang([k.custCode], k.principle))(k.custCode)?.customerNo;
    // raw_data tersimpan sebagai string JSON; satu pelanggan saja yang dibongkar.
    const [a] = no ? (await db.execute(sql`SELECT j->>'mobilePhone' AS hp, j->>'workPhone' AS kantor FROM (SELECT (raw_data #>> '{}')::jsonb AS j FROM customer WHERE "customerNo" = ${no} LIMIT 1) x`)).rows as { hp: string | null; kantor: string | null }[] : [];
    const calon = [a?.hp, a?.kantor].flatMap((x) => { const n = periksaNomor(x); return "nomor" in n ? [n.nomor] : []; });
    const milikSales = calon.length ? (await db.execute(sql`SELECT no_hp FROM sales_profile WHERE no_hp = ANY(${sql.param(calon)}::text[])`)).rows.map((x) => x.no_hp) : [];
    const lama = calon.find((x) => !milikSales.includes(x)) ?? null;
    return { nomor: lama, asal: lama ? "accurate" : null, sudah: r.belum !== null, belum: r.belum };
}

const tolak = (status: number, kode: string, error: string): { galat: GalatOrder } => ({ galat: { status, kode, error } });
/**
 * Jawaban langkah Telepon: `nomor`, atau `belum` = alasan nomornya belum didapat. Statusnya (masih benar, ganti, baru) dihitung di sini dari nomor yang tercatat, bukan dari layar.
 * Kiriman tertunda dan susulan yang ternyata berisi HP Sales tetap diterima supaya check-out sesudahnya tidak tertahan; nomornya tidak pernah berlaku (BERLAKU).
 */
export async function tulisTelepon(body: Record<string, unknown> & Kunjungan, c: KonteksTulis): Promise<{ galat: GalatOrder } | TeleponToko> {
    const { salesCode, custCode, principle, date } = body, k = { salesCode, custCode, principle, date }, id = String(body.id ?? "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return tolak(400, "INPUT_TIDAK_VALID", "Data kunjungan belum lengkap. Muat ulang halaman.");
    const alasan = body.belum == null ? null : ALASAN_TELEPON.find((x) => x.kode === body.belum)?.kode, cek = body.belum == null ? periksaNomor(body.nomor) : null;
    if (alasan === undefined) return tolak(400, "ALASAN_TIDAK_VALID", "Pilih alasan nomornya belum didapat.");
    if (cek && "error" in cek) return tolak(400, "TELEPON_TIDAK_SAH", cek.error);
    const nomor = cek?.nomor ?? null, kini = new Date(), terlambat = Boolean(c.susulan) || body.tertunda === true;
    if (nomor && !terlambat && (await db.execute(sql`SELECT 1 FROM sales_profile WHERE no_hp = ${nomor} LIMIT 1`)).rows.length > 0) return tolak(409, "TELEPON_SALES", "Nomor ini terdaftar sebagai HP Sales. Isi nomor milik toko.");
    const lama = (await teleponToko(k)).nomor;
    const pada = c.susulan ? jamSusulan(body.waktuPerangkat, date, c.susulan.diterima) ?? c.susulan.diterima : (terlambat ? waktuLuring(body.waktuPerangkat, date, kini) : null) ?? kini;
    const galat = await db.transaction(async (tx) => {
        const salah = await galatBukanRute(tx, { ...k, penulis: { pemilik: c.pemilik, hariIni: c.hariIni } });
        if (salah) return { galat: salah };
        const [ao] = await tx.select({ id: aoControlDaily.id }).from(aoControlDaily).where(and(eq(aoControlDaily.salesCode, salesCode), eq(aoControlDaily.custCode, custCode),
            eq(aoControlDaily.principle, principle), eq(aoControlDaily.date, date), isNotNull(aoControlDaily.checkinAt))).limit(1);
        if (!ao) return tolak(409, "BELUM_CHECKIN", "Toko ini belum check-in hari ini. Check-in dulu, lalu isi nomor teleponnya.");
        await tx.insert(tokoTelepon).values({ id, kodeToko: kodeToko(custCode), custCode, salesCode, principle, tanggal: date, status: !nomor ? "belum" : nomor === lama ? "benar" : lama ? "ganti" : "baru", nomor, alasan,
            oleh: c.petugas.id, olehNama: c.petugas.nama, pada }).onConflictDoNothing();
        return null;
    });
    return galat ?? { nomor: nomor ?? lama, asal: nomor ? "kunjungan" : lama ? "accurate" : null, sudah: true, belum: alasan };
}

/** `sama` = banyak toko lain yang memakai nomor yang sama; `belum` = alasan terakhir selama nomornya belum ada. */
export type BarisTelepon = { kode: string; nama: string; kota: string | null; principal: string[]; sales: string[]; nomor: string | null; oleh: string | null; pada: string | null; sama: number; belum: string | null };
/** Semua toko di JKS yang berjalan. `sales` null = semua. ponytail: ±6 ribu baris dikirim sekaligus supaya bisa dicari dan diunduh; bagi per halaman bila jauh bertambah. */
export async function daftarTelepon(sales: string[] | null): Promise<BarisTelepon[]> {
    if (sales?.length === 0) return [];
    return (await db.execute(sql`WITH b AS MATERIALIZED (SELECT * FROM ${BERLAKU} x), n AS (SELECT nomor, count(*)::int AS n FROM b GROUP BY 1),
            l AS (SELECT DISTINCT ON (kode_toko) kode_toko, alasan FROM toko_telepon WHERE status = 'belum' ORDER BY kode_toko, pada DESC),
            j AS (SELECT cust_code AS kode, min(cust_name) AS nama, min(kota) AS kota, array_agg(DISTINCT principle ORDER BY principle) AS principal, array_agg(DISTINCT sales_name ORDER BY sales_name) AS sales
                FROM jks_master WHERE is_active AND ${sales === null ? sql`true` : sql`sales_code = ANY(${sql.param(sales)}::text[])`} GROUP BY 1)
        SELECT j.*, b.nomor, b.oleh_nama AS oleh, to_char(b.pada AT TIME ZONE 'Asia/Makassar', 'YYYY-MM-DD') AS pada, coalesce(n.n - 1, 0) AS sama, CASE WHEN b.nomor IS NULL THEN l.alasan END AS belum
        FROM j LEFT JOIN b ON b.kode_toko = CASE WHEN j.kode ~ '^[^-]+-[^-]+-.+$' THEN regexp_replace(j.kode, '-[^-]*$', '') ELSE j.kode END LEFT JOIN n ON n.nomor = b.nomor
            LEFT JOIN l ON l.kode_toko = CASE WHEN j.kode ~ '^[^-]+-[^-]+-.+$' THEN regexp_replace(j.kode, '-[^-]*$', '') ELSE j.kode END
        ORDER BY j.nama, j.kode`)).rows as BarisTelepon[];
}
