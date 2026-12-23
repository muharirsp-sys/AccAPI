/*
 * Tujuan: Peluang jual antarprincipal di Postgres (0057, tabel peluang_jual): dihitung sekali per bulan, dibagikan ke Sales pemilik rute, diputus BD bila pemiliknya
 *   tidak jelas, dan ditutup "berhasil" hanya dari faktur Accurate, bukan dari pengakuan.
 * Caller: app/api/form-kontrol/peluang/route.ts, ./item-super-db (jadwal malam), lib/kpi/db + lib/kpi-sales-db (kodeDasar, namaRapi). Dependensi: lib/db, ./peluang (murni), item_super, omzet_barang_hari, jks_master.
 * Main Functions: segarkanPeluang, daftarPeluang, ubahPeluang. Side Effects: INSERT/UPDATE peluang_jual. Tidak memanggil Accurate.
 */
import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import type { GalatOrder } from "@/lib/order-cabang";
import { kalimatPeluang, susunPeluang, type BahanPrincipal, type BarisToko, type Faktor, type JenisPeluang, type StatusPeluang } from "./peluang";
import { tambahHari } from "./saran-stok";

const daftar = (x: readonly string[]) => sql`${sql.param([...x])}::text[]`;
/** Kode toko tanpa akhiran divisi: "C-AB01-KN" -> "C-AB01"; "C-AB01" tetap. */
/** Nama principal ditulis sama di semua sumber: cabang faktur, divisi pelanggan, JKS, dan kolom cabang file closing. */
export const kunciPrincipal = (k: ReturnType<typeof sql>) => sql`regexp_replace(upper(btrim(coalesce(${k}, ''))), '\\s+', ' ', 'g')`;
export const kodeDasar = (k: SQL) => sql`CASE WHEN ${k} ~ '^[^-]+-[^-]+-.+$' THEN regexp_replace(${k}, '-[^-]*$', '') ELSE ${k} END`;
/** Nama yang sudah dirapikan: dua divisi dianggap toko yang sama hanya bila kode dasar DAN nama ini sama (Q1158). */
export const namaRapi = (k: SQL) => sql`regexp_replace(upper(${k}), '[^A-Z0-9]', '', 'g')`;

async function bacaBahan(hariIni: string) {
    const [t, i] = await Promise.all([
        // Grup toko (Q1158): kode dasar sama DAN nama sama di semua cabang; yang namanya berbeda tidak dianggap toko yang sama.
        db.execute(sql`WITH c AS MATERIALIZED (SELECT ${kodeDasar(sql`c."customerNo"`)} AS toko, c."customerNo" AS no, btrim(c.name) AS nama, ${namaRapi(sql`c.name`)} AS nm, upper(btrim(c.category_name)) AS kategori, coalesce(b.name, c.branch_name) AS principle
                FROM customer c LEFT JOIN branch b ON b.id = c.branch_id WHERE NOT coalesce(c.suspended, false) AND NOT coalesce(b.suspended, false)),
            o AS MATERIALIZED (SELECT customer_no AS no, (count(DISTINCT tanggal) FILTER (WHERE tanggal > ${tambahHari(hariIni, -90)}::date AND dpp > 0))::int AS h, coalesce(sum(dpp) FILTER (WHERE tanggal > ${tambahHari(hariIni, -90)}::date), 0)::float8 AS d,
                    to_char(max(tanggal) FILTER (WHERE dpp > 0), 'YYYY-MM-DD') AS terakhir, (array_agg(salesman_id ORDER BY tanggal DESC))[1] AS sales
                FROM omzet_barang_hari WHERE tanggal > ${tambahHari(hariIni, -183)}::date GROUP BY 1),
            g AS (SELECT c.toko FROM c LEFT JOIN o USING (no) GROUP BY c.toko HAVING count(DISTINCT c.nm) = 1 AND count(DISTINCT c.kategori) = 1 AND min(c.kategori) IN ('TT', 'MT') AND count(DISTINCT c.principle) FILTER (WHERE o.h > 0) >= 2),
            j AS (SELECT cust_code AS toko, principle, min(sales_code) AS sales FROM jks_master WHERE is_active GROUP BY 1, 2 HAVING count(DISTINCT sales_code) = 1)
            SELECT DISTINCT ON (c.toko, c.principle) c.toko, c.nama, c.kategori, c.principle, c.no AS "customerNo", coalesce(o.h, 0) AS hari90, coalesce(o.d, 0) AS dpp90, o.terakhir, coalesce(j.sales, sp.sales_code) AS sales
            FROM c LEFT JOIN o USING (no) LEFT JOIN j ON j.toko = c.toko AND j.principle = c.principle
                LEFT JOIN accurate_employee e ON e.id = o.sales AND NOT coalesce(e.suspended, false) LEFT JOIN sales_profile sp ON sp.sales_code = e.number
            -- ANY(ARRAY()) = saringan hash; JOIN g ditaksir 1 baris dan memindai ulang c per toko (data nyata: 27 dtk, dengan ini 3,5 dtk).
            WHERE c.toko = ANY(ARRAY(SELECT toko FROM g)) AND c.principle IS NOT NULL AND c.principle <> 'Kantor Pusat' ORDER BY c.toko, c.principle, o.h DESC NULLS LAST, c.no`),
        db.execute(sql`SELECT s.principle, s.channel, s.kode_barang AS kode, s.nama_barang AS nama, coalesce(bool_or(i.quantity > 0), false) AS stok,
                EXISTS (SELECT 1 FROM promo_rule r WHERE r.active AND r.item_code = s.kode_barang) AS program
            FROM (SELECT *, row_number() OVER (PARTITION BY principle, channel ORDER BY peringkat) AS u FROM item_super WHERE sales_code = '') s LEFT JOIN item i ON i.no = s.kode_barang WHERE s.u <= 3 GROUP BY 1, 2, 3, 4, s.peringkat ORDER BY s.peringkat`),
    ]);
    const per = new Map<string, { kode: string; nama: string; stok: boolean; program: boolean }[]>();
    for (const r of i.rows as { principle: string; channel: string; kode: string; nama: string; stok: boolean; program: boolean }[]) per.set(`${r.principle}|${r.channel}`, [...(per.get(`${r.principle}|${r.channel}`) ?? []), r]);
    const bahan = (principle: string, kategori: string): BahanPrincipal => {
        const b = per.get(`${principle}|${kategori === "MT" ? "MT" : "GT"}`) ?? [];
        return { barang: b.map(({ kode, nama }) => ({ kode, nama })), stok: b.length ? Math.round((b.filter((x) => x.stok).length / b.length) * 100) : null, program: b.some((x) => x.program) };
    };
    return { baris: t.rows as BarisToko[], bahan };
}

/**
 * Tiap malam: peluang yang tokonya sudah difakturkan principal itu ditutup "berhasil"; daftar bulan baru dibuat sekali. Toko yang menolak atau dibuang BD dalam
 * 90 hari terakhir tidak ditawarkan lagi. `paksa` = Admin menambah peluang bulan berjalan (yang sudah ada tidak ditimpa).
 */
export async function segarkanPeluang(hariIni: string, paksa = false): Promise<{ baru: number; berhasil: number }> {
    const periode = hariIni.slice(0, 7);
    const h = await db.execute(sql`UPDATE peluang_jual p SET status = 'berhasil', diubah_oleh = 'faktur', diubah_pada = now() WHERE p.status IN ('diteruskan', 'ditawarkan')
        AND EXISTS (SELECT 1 FROM omzet_barang_hari o WHERE o.customer_no = p.customer_no AND o.cabang = p.principle AND o.dpp > 0 AND o.tanggal >= (p.dibuat_pada AT TIME ZONE 'Asia/Makassar')::date)`);
    const [ada] = (await db.execute(sql`SELECT EXISTS (SELECT 1 FROM peluang_jual WHERE periode = ${periode}) AS ada`)).rows as { ada: boolean }[];
    if (ada.ada && !paksa) return { baru: 0, berhasil: h.rowCount ?? 0 };
    // Yang sudah ada bulan ini ikut dihitung ke batas per toko dan per Sales, apa pun statusnya.
    const [{ baris, bahan }, lama] = await Promise.all([bacaBahan(hariIni), db.execute(sql`SELECT kode_toko AS toko, principle, sales_code AS sales, periode = ${periode} AS kini FROM peluang_jual
        WHERE periode = ${periode} OR (status IN ('ditolak', 'dibuang') AND diubah_pada > now() - interval '90 days')`)]);
    const tercatat = lama.rows as { toko: string; principle: string; sales: string | null; kini: boolean }[];
    const p = susunPeluang(baris, bahan, new Set(tercatat.map((x) => `${x.toko}|${x.principle}`)), tercatat.filter((x) => x.kini));
    const isi = JSON.stringify(p.map((x) => ({ id: randomUUID(), ...x, faktor: { ...x.faktor, jenis: x.jenis, terakhir: x.terakhir, sejenisPersen: x.sejenis }, status: x.salesCode ? "diteruskan" : "menunggu_bd" })));
    const r = await db.execute(sql`INSERT INTO peluang_jual (id, periode, kode_toko, cust_name, principle, customer_no, sales_code, skor, faktor, barang, status)
        SELECT x.id, ${periode}, x."kodeToko", x."custName", x.principle, x."customerNo", x."salesCode", x.skor, x.faktor, x.barang, x.status
        FROM jsonb_to_recordset(${isi}::jsonb) AS x(id text, "kodeToko" text, "custName" text, principle text, "customerNo" text, "salesCode" text, skor int, faktor jsonb, barang jsonb, status text)
        ON CONFLICT ON CONSTRAINT peluang_jual_unik DO NOTHING`);
    return { baru: r.rowCount ?? 0, berhasil: h.rowCount ?? 0 };
}

export type BarisPeluang = { id: string; kodeToko: string; custName: string; principle: string; salesCode: string | null; salesName: string | null; skor: number; kalimat: string; barang: { kode: string; nama: string }[]; status: StatusPeluang; catatan: string | null };
/** Peluang bulan ini. `kode` null = semua (Admin/BD), termasuk yang menunggu BD. */
export async function daftarPeluang(kode: string[] | null, hariIni: string): Promise<BarisPeluang[]> {
    if (kode?.length === 0) return [];
    const r = (await db.execute(sql`SELECT p.id, p.kode_toko AS "kodeToko", p.cust_name AS "custName", p.principle, p.sales_code AS "salesCode", (SELECT s.sales_name FROM sales_profile s WHERE s.sales_code = p.sales_code LIMIT 1) AS "salesName",
            p.skor, p.faktor, p.barang, p.status, p.catatan FROM peluang_jual p WHERE p.periode = ${hariIni.slice(0, 7)} AND ${kode === null ? sql`true` : sql`p.sales_code = ANY(${daftar(kode)})`}
        ORDER BY array_position(ARRAY['menunggu_bd', 'diteruskan', 'ditawarkan', 'berhasil', 'ditolak', 'dibuang'], p.status), p.skor DESC, p.cust_name LIMIT 600`)).rows as (Omit<BarisPeluang, "kalimat"> & { faktor: Faktor & { jenis: JenisPeluang; terakhir: string | null; sejenisPersen: number } })[];
    return r.map(({ faktor, ...x }) => ({ ...x, kalimat: kalimatPeluang({ jenis: faktor.jenis, sejenis: faktor.sejenisPersen, faktor }, faktor.terakhir?.split("-").reverse().join("/") ?? null) }));
}

const DARI: Record<string, StatusPeluang[]> = { diteruskan: ["menunggu_bd"], dibuang: ["menunggu_bd", "diteruskan"], ditawarkan: ["diteruskan"], ditolak: ["diteruskan", "ditawarkan"] };
/** `kode` null = Admin/BD. Sales dan SPV hanya mencatat hasil penawaran di cakupannya; meneruskan dan membuang = Admin/BD. */
export async function ubahPeluang(d: { id: string; status: string; salesCode: string; catatan: string; oleh: string; kode: string[] | null }): Promise<{ galat: GalatOrder } | { id: string }> {
    const tolak = (status: number, kode: string, error: string) => ({ galat: { status, kode, error } }), dari = DARI[d.status], catatan = d.catatan.trim().slice(0, 300);
    if (!dari) return tolak(400, "STATUS_TIDAK_VALID", "Status peluang tidak dikenal.");
    if ((d.status === "diteruskan" || d.status === "dibuang") && d.kode !== null) return tolak(403, "FORBIDDEN", "Peluang diteruskan atau dibuang oleh BD atau Admin.");
    if ((d.status === "ditolak" || d.status === "dibuang") && catatan.length < 5) return tolak(400, "ALASAN_KOSONG", "Tulis alasannya (minimal 5 huruf).");
    if (d.status === "diteruskan" && !(await db.execute(sql`SELECT 1 FROM sales_profile sp JOIN accurate_employee e ON e.number = sp.sales_code JOIN branch b ON b.id = e.branch_id
        WHERE sp.sales_code = ${d.salesCode} AND NOT coalesce(e.suspended, false) AND b.name = (SELECT principle FROM peluang_jual WHERE id = ${d.id})`)).rows.length) return tolak(400, "SALES_TIDAK_VALID", "Pilih Sales aktif di principal ini.");
    const r = await db.execute(sql`UPDATE peluang_jual SET status = ${d.status}, catatan = coalesce(${catatan || null}, catatan), sales_code = CASE WHEN ${d.status} = 'diteruskan' THEN ${d.salesCode} ELSE sales_code END, diubah_oleh = ${d.oleh}, diubah_pada = now()
        WHERE id = ${d.id} AND status = ANY(${daftar(dari)}) AND ${d.kode === null ? sql`true` : sql`sales_code = ANY(${daftar(d.kode)})`} RETURNING id`);
    return r.rows.length ? { id: d.id } : tolak(409, "PELUANG_BERUBAH", "Peluang ini sudah berubah atau bukan milik Anda. Muat ulang daftar.");
}
