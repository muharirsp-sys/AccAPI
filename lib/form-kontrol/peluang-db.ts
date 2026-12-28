/*
 * Tujuan: Peluang jual antarprincipal di Postgres (0057, tabel peluang_jual): dihitung sekali per bulan, dibagikan ke Sales pemilik rute, diputus BD bila pemiliknya
 *   tidak jelas, dan ditutup "berhasil" hanya dari faktur Accurate, bukan dari pengakuan.
 * Caller: app/api/form-kontrol/peluang/route.ts, app/api/pelanggan (usulan, hasil), ./item-super-db (jadwal malam), lib/kpi/db + lib/kpi-sales-db + lib/pelanggan/db (kodeDasar, namaRapi). Dependensi: lib/db, ./peluang (murni), item_super,
 *   omzet_barang_hari, jks_master, toko_grup (0064), barang_katalog + barang_relasi yang disahkan BD (0062).
 * Main Functions: segarkanPeluang, daftarPeluang, ubahPeluang, usulkanPeluang, hasilPeluang. Side Effects: INSERT/UPDATE peluang_jual. Tidak memanggil Accurate.
 */
import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import type { GalatOrder } from "@/lib/order-cabang";
import { kalimatPeluang, susunPeluang, type BahanPrincipal, type BarisToko, type Faktor, type JenisPeluang, type StatusPeluang } from "./peluang";
import { tambahHari } from "./saran-stok";

const daftar = (x: readonly string[]) => sql`${sql.param([...x])}::text[]`;
/** Nama principal ditulis sama di semua sumber: cabang faktur, divisi pelanggan, JKS, dan kolom cabang file closing. */
export const kunciPrincipal = (k: ReturnType<typeof sql>) => sql`regexp_replace(upper(btrim(coalesce(${k}, ''))), '\\s+', ' ', 'g')`;
/** Kode toko tanpa akhiran divisi: "C-AB01-KN" -> "C-AB01"; "C-AB01" tetap. */
export const kodeDasar = (k: SQL) => sql`CASE WHEN ${k} ~ '^[^-]+-[^-]+-.+$' THEN regexp_replace(${k}, '-[^-]*$', '') ELSE ${k} END`;
/** Nama yang sudah dirapikan: dua divisi dianggap toko yang sama hanya bila kode dasar DAN nama ini sama (Q1158). */
export const namaRapi = (k: SQL) => sql`regexp_replace(upper(${k}), '[^A-Z0-9]', '', 'g')`;

/**
 * Kesesuaian kebutuhan (Q1157-Q1160, bobot 25): bagian hubungan pelengkap yang sudah DISAHKAN BD ke principal itu, yang jenis asalnya dibeli toko dari principal lain
 * 90 hari terakhir. Principal tanpa hubungan sah = null (faktornya tidak dihitung). Tiga jenis yang cocok sudah dianggap penuh.
 */
async function bacaKecocokan(hariIni: string): Promise<(toko: string, principle: string) => number | null> {
    const R = sql`SELECT DISTINCT ${kunciPrincipal(sql`principal_asal`)} AS pa, upper(btrim(jenis_asal)) AS ja, ${kunciPrincipal(sql`principal_tujuan`)} AS pt FROM barang_relasi WHERE status = 'sah' AND hubungan = 'pelengkap' AND ${kunciPrincipal(sql`principal_asal`)} <> ${kunciPrincipal(sql`principal_tujuan`)}`;
    const total = new Map(((await db.execute(sql`WITH r AS (${R}) SELECT pt, count(*)::int AS n FROM r GROUP BY 1`)).rows as { pt: string; n: number }[]).map((x) => [x.pt, x.n]));
    if (!total.size) return () => null;
    const r = (await db.execute(sql`WITH r AS MATERIALIZED (${R}), k AS MATERIALIZED (SELECT item_no, ${kunciPrincipal(sql`principal`)} AS p, upper(btrim(jenis)) AS j FROM barang_katalog WHERE status = 'sah'),
            b AS (SELECT DISTINCT ${kodeDasar(sql`o.customer_no`)} AS toko, k.p, k.j FROM omzet_barang_hari o JOIN k ON k.item_no = o.item_no WHERE o.dpp > 0 AND o.tanggal > ${tambahHari(hariIni, -90)}::date AND EXISTS (SELECT 1 FROM r WHERE r.pa = k.p AND r.ja = k.j))
        SELECT b.toko, r.pt, count(*)::int AS n FROM b JOIN r ON r.pa = b.p AND r.ja = b.j GROUP BY 1, 2`)).rows as { toko: string; pt: string; n: number }[];
    const cocok = new Map(r.map((x) => [`${x.toko}|${x.pt}`, x.n]));
    return (toko, principle) => { const p = principle.trim().toUpperCase().replace(/\s+/g, " "), n = total.get(p); return n ? Math.min(100, Math.round(((cocok.get(`${toko}|${p}`) ?? 0) / Math.min(3, n)) * 100)) : null; };
}

async function bacaBahan(hariIni: string) {
    const [t, i, kecocokan] = await Promise.all([
        // Grup toko (Q1158): kode dasar sama DAN nama sama di semua cabang, atau semua namanya sudah disahkan petugas (toko_grup). Yang diputus "bukan toko yang sama" tidak pernah ikut.
        db.execute(sql`WITH c AS MATERIALIZED (SELECT ${kodeDasar(sql`c."customerNo"`)} AS toko, c."customerNo" AS no, btrim(c.name) AS nama, ${namaRapi(sql`c.name`)} AS nm, upper(btrim(c.category_name)) AS kategori, coalesce(b.name, c.branch_name) AS principle
                FROM customer c LEFT JOIN branch b ON b.id = c.branch_id WHERE NOT coalesce(c.suspended, false) AND NOT coalesce(b.suspended, false)),
            o AS MATERIALIZED (SELECT customer_no AS no, (count(DISTINCT tanggal) FILTER (WHERE tanggal > ${tambahHari(hariIni, -90)}::date AND dpp > 0))::int AS h, coalesce(sum(dpp) FILTER (WHERE tanggal > ${tambahHari(hariIni, -90)}::date), 0)::float8 AS d,
                    to_char(max(tanggal) FILTER (WHERE dpp > 0), 'YYYY-MM-DD') AS terakhir, (array_agg(salesman_id ORDER BY tanggal DESC))[1] AS sales
                FROM omzet_barang_hari WHERE tanggal > ${tambahHari(hariIni, -183)}::date GROUP BY 1),
            g AS (SELECT c.toko FROM c LEFT JOIN o USING (no) LEFT JOIN toko_grup tg ON tg.kode_toko = c.toko GROUP BY c.toko HAVING (count(DISTINCT c.nm) = 1 OR bool_and(coalesce(c.nm = ANY(tg.nama_sah), false))) AND bool_and(tg.keputusan IS DISTINCT FROM 'beda_toko') AND count(DISTINCT c.kategori) = 1 AND min(c.kategori) IN ('TT', 'MT') AND count(DISTINCT c.principle) FILTER (WHERE o.h > 0) >= 2),
            j AS (SELECT cust_code AS toko, principle, min(sales_code) AS sales FROM jks_master WHERE is_active GROUP BY 1, 2 HAVING count(DISTINCT sales_code) = 1)
            SELECT DISTINCT ON (c.toko, c.principle) c.toko, c.nama, c.kategori, c.principle, c.no AS "customerNo", coalesce(o.h, 0) AS hari90, coalesce(o.d, 0) AS dpp90, o.terakhir, coalesce(j.sales, sp.sales_code) AS sales
            FROM c LEFT JOIN o USING (no) LEFT JOIN j ON j.toko = c.toko AND j.principle = c.principle
                LEFT JOIN accurate_employee e ON e.id = o.sales AND NOT coalesce(e.suspended, false) LEFT JOIN sales_profile sp ON sp.sales_code = e.number
            -- ANY(ARRAY()) = saringan hash; JOIN g ditaksir 1 baris dan memindai ulang c per toko (data nyata: 27 dtk, dengan ini 3,5 dtk).
            WHERE c.toko = ANY(ARRAY(SELECT toko FROM g)) AND c.principle IS NOT NULL AND c.principle <> 'Kantor Pusat' ORDER BY c.toko, c.principle, o.h DESC NULLS LAST, c.no`),
        db.execute(sql`SELECT s.principle, s.channel, s.kode_barang AS kode, s.nama_barang AS nama, coalesce(bool_or(i.quantity > 0), false) AS stok,
                EXISTS (SELECT 1 FROM promo_rule r WHERE r.active AND r.item_code = s.kode_barang) AS program
            FROM (SELECT *, row_number() OVER (PARTITION BY principle, channel ORDER BY peringkat) AS u FROM item_super WHERE sales_code = '') s LEFT JOIN item i ON i.no = s.kode_barang WHERE s.u <= 3 GROUP BY 1, 2, 3, 4, s.peringkat ORDER BY s.peringkat`),
        bacaKecocokan(hariIni),
    ]);
    const per = new Map<string, { kode: string; nama: string; stok: boolean; program: boolean }[]>();
    for (const r of i.rows as { principle: string; channel: string; kode: string; nama: string; stok: boolean; program: boolean }[]) per.set(`${r.principle}|${r.channel}`, [...(per.get(`${r.principle}|${r.channel}`) ?? []), r]);
    const bahan = (principle: string, kategori: string): BahanPrincipal => {
        const b = per.get(`${principle}|${kategori === "MT" ? "MT" : "GT"}`) ?? [];
        return { barang: b.map(({ kode, nama }) => ({ kode, nama })), stok: b.length ? Math.round((b.filter((x) => x.stok).length / b.length) * 100) : null, program: b.some((x) => x.program) };
    };
    return { baris: t.rows as BarisToko[], bahan, kecocokan };
}

/**
 * Tiap malam: peluang yang tokonya sudah difakturkan principal itu ditutup "berhasil"; daftar bulan baru dibuat sekali. Toko yang menolak atau dibuang BD dalam
 * 90 hari terakhir tidak ditawarkan lagi. `paksa` = Admin menambah peluang bulan berjalan (yang sudah ada tidak ditimpa).
 */
export async function segarkanPeluang(hariIni: string, paksa = false): Promise<{ baru: number; berhasil: number }> {
    const periode = hariIni.slice(0, 7);
    // Usulan untuk toko yang waktu itu belum terdaftar di divisi tujuan: dihubungkan begitu pelanggannya ada, supaya fakturnya dikenali.
    await db.execute(sql`UPDATE peluang_jual p SET customer_no = c."customerNo" FROM customer c JOIN branch b ON b.id = c.branch_id WHERE p.pengusul IS NOT NULL AND p.customer_no = p.kode_toko AND p.status IN ('menunggu_bd', 'diteruskan', 'ditawarkan')
        AND NOT coalesce(c.suspended, false) AND ${kodeDasar(sql`c."customerNo"`)} = p.kode_toko AND c."customerNo" <> p.kode_toko AND b.name = p.principle AND ${namaRapi(sql`c.name`)} = ${namaRapi(sql`p.cust_name`)}`);
    const h = await db.execute(sql`UPDATE peluang_jual p SET status = 'berhasil', diubah_oleh = 'faktur', diubah_pada = now() WHERE p.status IN ('diteruskan', 'ditawarkan')
        AND NOT coalesce((p.faktor->>'sudahBeli')::boolean, false) -- toko yang memang sudah membeli waktu diusulkan bukan keberhasilan
        AND EXISTS (SELECT 1 FROM omzet_barang_hari o WHERE o.customer_no = p.customer_no AND o.cabang = p.principle AND o.dpp > 0 AND o.tanggal >= (p.dibuat_pada AT TIME ZONE 'Asia/Makassar')::date)`);
    const [ada] = (await db.execute(sql`SELECT EXISTS (SELECT 1 FROM peluang_jual WHERE periode = ${periode} AND pengusul IS NULL) AS ada`)).rows as { ada: boolean }[];
    if (ada.ada && !paksa) return { baru: 0, berhasil: h.rowCount ?? 0 };
    // Yang sudah ada bulan ini ikut dihitung ke batas per toko dan per Sales, apa pun statusnya. Usulan orang tidak memakan batas itu, hanya tidak ditulis dua kali.
    const [{ baris, bahan, kecocokan }, lama] = await Promise.all([bacaBahan(hariIni), db.execute(sql`SELECT kode_toko AS toko, principle, sales_code AS sales, periode = ${periode} AND pengusul IS NULL AS kini FROM peluang_jual
        WHERE periode = ${periode} OR (status IN ('ditolak', 'dibuang') AND diubah_pada > now() - interval '90 days')`)]);
    const tercatat = lama.rows as { toko: string; principle: string; sales: string | null; kini: boolean }[];
    const p = susunPeluang(baris, bahan, new Set(tercatat.map((x) => `${x.toko}|${x.principle}`)), tercatat.filter((x) => x.kini), kecocokan);
    const isi = JSON.stringify(p.map((x) => ({ id: randomUUID(), ...x, faktor: { ...x.faktor, jenis: x.jenis, terakhir: x.terakhir, sejenisPersen: x.sejenis }, status: x.salesCode ? "diteruskan" : "menunggu_bd" })));
    const r = await db.execute(sql`INSERT INTO peluang_jual (id, periode, kode_toko, cust_name, principle, customer_no, sales_code, skor, faktor, barang, status)
        SELECT x.id, ${periode}, x."kodeToko", x."custName", x.principle, x."customerNo", x."salesCode", x.skor, x.faktor, x.barang, x.status
        FROM jsonb_to_recordset(${isi}::jsonb) AS x(id text, "kodeToko" text, "custName" text, principle text, "customerNo" text, "salesCode" text, skor int, faktor jsonb, barang jsonb, status text)
        ON CONFLICT ON CONSTRAINT peluang_jual_unik DO NOTHING`);
    return { baru: r.rowCount ?? 0, berhasil: h.rowCount ?? 0 };
}

export type BarisPeluang = { id: string; kodeToko: string; custName: string; principle: string; salesCode: string | null; salesName: string | null; skor: number; kalimat: string; barang: { kode: string; nama: string }[]; status: StatusPeluang; catatan: string | null; /** nama yang mengusulkan; null = ditemukan hitungan bulanan */ pengusul: string | null };
/** Peluang bulan ini. `kode` null = semua (Admin/BD), termasuk yang menunggu BD. `di` = hanya satu toko di divisi yang boleh dibaca pemanggil (Pelanggan 360): menurut kode pelanggannya, atau namanya bila toko itu belum terdaftar di principal tujuan. */
export async function daftarPeluang(kode: string[] | null, hariIni: string, di?: { toko: string; divisi: string[] | null; no: string[]; nama: string[] }): Promise<BarisPeluang[]> {
    if (kode?.length === 0) return [];
    const r = (await db.execute(sql`SELECT p.id, p.kode_toko AS "kodeToko", p.cust_name AS "custName", p.principle, p.sales_code AS "salesCode", (SELECT s.sales_name FROM sales_profile s WHERE s.sales_code = p.sales_code LIMIT 1) AS "salesName",
            p.skor, p.faktor, p.barang, p.status, p.catatan, p.pengusul_nama AS pengusul, p.usulan FROM peluang_jual p WHERE p.periode = ${hariIni.slice(0, 7)} AND ${kode === null ? sql`true` : sql`p.sales_code = ANY(${daftar(kode)})`}
            AND ${di ? sql`p.kode_toko = ${di.toko} AND (p.customer_no = ANY(${daftar(di.no)}) OR (p.customer_no = p.kode_toko AND ${namaRapi(sql`p.cust_name`)} = ANY(${daftar(di.nama)}))) AND ${di.divisi === null ? sql`true` : sql`${kunciPrincipal(sql`p.principle`)} = ANY(${daftar(di.divisi)})`}` : sql`true`}
        ORDER BY array_position(ARRAY['menunggu_bd', 'diteruskan', 'ditawarkan', 'berhasil', 'ditolak', 'dibuang'], p.status), p.skor DESC, p.cust_name LIMIT 600`)).rows as (Omit<BarisPeluang, "kalimat"> & { faktor: Faktor & { jenis: JenisPeluang; terakhir: string | null; sejenisPersen: number; sudahBeli?: boolean }; usulan: string | null })[];
    return r.map(({ faktor, usulan, ...x }) => ({ ...x, kalimat: x.pengusul !== null ? `Diusulkan ${x.pengusul}: ${usulan ?? ""}${faktor.sudahBeli ? " Toko ini sudah membeli principal ini 90 hari terakhir." : ""}` : kalimatPeluang({ jenis: faktor.jenis, sejenis: faktor.sejenisPersen, faktor }, faktor.terakhir?.split("-").reverse().join("/") ?? null) }));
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

/**
 * Usulan dari siapa pun yang mengenal tokonya (Q1161). Langsung ke Sales principal itu bila toko sudah disahkan, terdaftar di divisinya, pemiliknya jelas, dan belum membeli; selain itu ke BD.
 * `tercatat` false = toko dan principal itu sudah ada di daftar bulan ini; hanya untuk jejak audit, tidak dijawabkan ke pengusul, karena daftar itu berisi principal yang belum dibeli tokonya. Omzetnya tetap mengikuti faktur, tidak dihitung dua kali.
 */
export async function usulkanPeluang(d: { customerNo: string; principle: string; alasan: string; oleh: string; olehNama: string }, hariIni: string): Promise<{ galat: GalatOrder } | { tercatat: boolean }> {
    const tolak = (status: number, kode: string, error: string) => ({ galat: { status, kode, error } }), alasan = d.alasan.trim(), n90 = tambahHari(hariIni, -90), baru = Array.from({ length: 8 }, (_, i) => tambahHari(hariIni, -i).split("-").reverse().join("/"));
    if (alasan.length < 10 || alasan.length > 300) return tolak(400, "ALASAN_KOSONG", "Tulis alasan usulannya, 10 sampai 300 huruf.");
    const [t] = (await db.execute(sql`WITH a AS (SELECT ${kodeDasar(sql`c."customerNo"`)} AS toko, btrim(c.name) AS nama, ${namaRapi(sql`c.name`)} AS nm, upper(btrim(c.category_name)) AS kategori FROM customer c WHERE c."customerNo" = ${d.customerNo} LIMIT 1),
            b AS (SELECT id, name FROM branch WHERE NOT coalesce(suspended, false) AND name <> 'Kantor Pusat' AND ${kunciPrincipal(sql`name`)} = ${kunciPrincipal(sql`${d.principle}::text`)} LIMIT 1),
            c AS (SELECT c."customerNo" AS no FROM customer c, a, b WHERE c.branch_id = b.id AND NOT coalesce(c.suspended, false) AND ${kodeDasar(sql`c."customerNo"`)} = a.toko
                AND (${namaRapi(sql`c.name`)} = a.nm OR ${namaRapi(sql`c.name`)} = ANY((SELECT g.nama_sah FROM toko_grup g WHERE g.kode_toko = a.toko AND g.keputusan = 'satu_toko')::text[])) ORDER BY 1 LIMIT 1)
        SELECT a.toko, a.nama, b.name AS principle, (SELECT no FROM c) AS no, EXISTS (SELECT 1 FROM toko_grup g WHERE g.kode_toko = a.toko AND g.keputusan = 'satu_toko' AND a.nm = ANY(g.nama_sah)) AS sah,
            (SELECT to_char(max(o.tanggal), 'YYYY-MM-DD') FROM omzet_barang_hari o WHERE o.customer_no = (SELECT no FROM c) AND o.dpp > 0) AS terakhir,
            -- omzet_barang_hari bisa tertinggal beberapa menit: faktur beberapa hari terakhir dan order yang sudah masuk antrean juga berarti toko ini sudah membeli.
            (EXISTS (SELECT 1 FROM sales_invoice s WHERE s.customer_no = (SELECT no FROM c) AND s.number LIKE 'INV%' AND s.trans_date = ANY(${daftar(baru)}))
                OR EXISTS (SELECT 1 FROM invoice_outbox x WHERE x.customer_no = (SELECT no FROM c) AND x.state <> 'rejected' AND x.order_date > ${n90}::date)) AS berjalan,
            (SELECT CASE WHEN count(DISTINCT j.sales_code) = 1 THEN min(j.sales_code) END FROM jks_master j WHERE j.is_active AND j.principle = b.name AND j.cust_code IN (a.toko, (SELECT no FROM c))) AS sales,
            (SELECT coalesce(json_agg(json_build_object('kode', s.kode_barang, 'nama', s.nama_barang) ORDER BY s.peringkat), '[]') FROM (SELECT * FROM item_super i WHERE i.sales_code = '' AND i.principle = b.name AND i.channel = CASE WHEN a.kategori = 'MT' THEN 'MT' ELSE 'GT' END ORDER BY peringkat LIMIT 3) s) AS barang
        FROM a LEFT JOIN b ON true`)).rows as { toko: string; nama: string; principle: string | null; no: string | null; sah: boolean; terakhir: string | null; berjalan: boolean; sales: string | null; barang: { kode: string; nama: string }[] }[];
    if (!t) return tolak(404, "TOKO_TIDAK_ADA", "Toko tidak ditemukan.");
    if (!t.principle) return tolak(400, "PRINCIPAL_TIDAK_ADA", "Pilih principal dari daftar.");
    const sudahBeli = t.berjalan || (t.terakhir !== null && t.terakhir > n90), langsung = t.sah && t.no !== null && t.sales !== null && !sudahBeli, id = randomUUID();
    const faktor = { jenis: t.terakhir ? "berhenti" : "belum_pernah", terakhir: t.terakhir, sejenisPersen: 0, sudahBeli };
    const r = await db.execute(sql`INSERT INTO peluang_jual (id, periode, kode_toko, cust_name, principle, customer_no, sales_code, skor, faktor, barang, status, pengusul, pengusul_nama, usulan)
        VALUES (${id}, ${hariIni.slice(0, 7)}, ${t.toko}, ${t.nama}, ${t.principle}, ${t.no ?? t.toko}, ${langsung ? t.sales : null}, 0, ${JSON.stringify(faktor)}::jsonb, ${JSON.stringify(t.barang)}::jsonb, ${langsung ? "diteruskan" : "menunggu_bd"}, ${d.oleh}, ${d.olehNama}, ${alasan})
        ON CONFLICT ON CONSTRAINT peluang_jual_unik DO NOTHING`);
    return { tercatat: Boolean(r.rowCount) };
}

type Ulang = { matang30: number; ulang30: number; matang60: number; ulang60: number; matang90: number; ulang90: number };
export type HasilPeluang = { principle: string; peluang: number; ditawarkan: number; berhasil: number; omzet: number } & Ulang & { banding: Ulang };
export type HasilPengusul = { nama: string; usulan: number; berhasil: number };
/**
 * Hasil peluang 5 bulan terakhir (Q1162): berapa yang jadi pembelian pertama, lalu membeli lagi dalam 30/60/90 hari. `matang` = yang umurnya sudah melewati jendela itu; hanya ini penyebutnya.
 * `banding` = toko lain di principal yang sama yang juga mulai membeli (lagi) sesudah 90 hari tanpa pembelian, tanpa lewat daftar peluang.
 */
export async function hasilPeluang(hariIni: string): Promise<{ rows: HasilPeluang[]; pengusul: HasilPengusul[] }> {
    const awal = tambahHari(hariIni, -150), J = [30, 60, 90];
    const hitung = (dari: SQL) => sql.join(J.flatMap((n) => [sql`count(*) FILTER (WHERE ${dari} AND a.akhir - x.f >= ${n}::int)::int AS ${sql.raw(`m${n}`)}`, sql`count(*) FILTER (WHERE ${dari} AND a.akhir - x.f >= ${n}::int AND x.berikut - x.f <= ${n}::int)::int AS ${sql.raw(`u${n}`)}`]), sql`, `);
    const [r, u] = await Promise.all([
        db.execute(sql`WITH a AS (SELECT max(tanggal) AS akhir, min(tanggal) AS mulai FROM omzet_barang_hari WHERE tanggal <= ${hariIni}::date),
                p AS MATERIALIZED (SELECT principle, customer_no, status, (dibuat_pada AT TIME ZONE 'Asia/Makassar')::date AS t0 FROM peluang_jual WHERE dibuat_pada >= ${awal}::date),
                d AS MATERIALIZED (SELECT cabang, customer_no, tanggal, sum(dpp) AS dpp FROM omzet_barang_hari WHERE dpp > 0 AND cabang IN (SELECT principle FROM p) GROUP BY 1, 2, 3),
                l AS (SELECT *, lag(tanggal) OVER w AS lalu, lead(tanggal) OVER w AS berikut FROM d WINDOW w AS (PARTITION BY cabang, customer_no ORDER BY tanggal)),
                x AS (SELECT l.cabang, l.customer_no, l.tanggal AS f, l.berikut, EXISTS (SELECT 1 FROM p WHERE p.principle = l.cabang AND p.customer_no = l.customer_no AND p.status = 'berhasil' AND l.tanggal >= p.t0) AS dari FROM l, a
                    WHERE l.tanggal >= (SELECT min(t0) FROM p) AND l.tanggal - coalesce(l.lalu, a.mulai) >= 90),
                h AS (SELECT x.cabang, coalesce(sum((SELECT sum(d.dpp) FROM d WHERE d.cabang = x.cabang AND d.customer_no = x.customer_no AND d.tanggal BETWEEN x.f AND x.f + 90)) FILTER (WHERE x.dari), 0)::float8 AS omzet, ${hitung(sql`x.dari`)} FROM x, a GROUP BY 1),
                z AS (SELECT x.cabang, ${hitung(sql`NOT x.dari`)} FROM x, a GROUP BY 1)
            SELECT p.principle, count(*)::int AS peluang, count(*) FILTER (WHERE p.status IN ('ditawarkan', 'berhasil', 'ditolak'))::int AS ditawarkan, count(*) FILTER (WHERE p.status = 'berhasil')::int AS berhasil, to_jsonb(h) AS h, to_jsonb(z) AS z
            FROM p LEFT JOIN h ON h.cabang = p.principle LEFT JOIN z ON z.cabang = p.principle GROUP BY p.principle, h.*, z.* ORDER BY 4 DESC, 2 DESC, 1`),
        db.execute(sql`SELECT max(pengusul_nama) AS nama, count(*)::int AS usulan, count(*) FILTER (WHERE status = 'berhasil')::int AS berhasil FROM peluang_jual WHERE pengusul IS NOT NULL AND dibuat_pada >= ${awal}::date GROUP BY pengusul ORDER BY 3 DESC, 2 DESC, 1 LIMIT 50`),
    ]);
    const ulang = (x: Record<string, number> | null): Ulang => ({ matang30: x?.m30 ?? 0, ulang30: x?.u30 ?? 0, matang60: x?.m60 ?? 0, ulang60: x?.u60 ?? 0, matang90: x?.m90 ?? 0, ulang90: x?.u90 ?? 0 });
    return { rows: (r.rows as { principle: string; peluang: number; ditawarkan: number; berhasil: number; h: Record<string, number> | null; z: Record<string, number> | null }[]).map(({ h, z, ...x }) => ({ ...x, omzet: Math.round(h?.omzet ?? 0), ...ulang(h), banding: ulang(z) })), pengusul: u.rows as HasilPengusul[] };
}
