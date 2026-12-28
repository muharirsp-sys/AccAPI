/*
 * Tujuan: Menjalankan syarat Pusat Aturan terhadap data yang tersalin dari Accurate (owner Q824, Q830, Q833, Q845, Q848). Hitungannya di Postgres dan hasilnya pasti; AI tidak ikut memutuskan. Baca saja.
 * Caller: ./{db,lihat,jalan}. Uji: ./aturan-pg.test.ts (juga membandingkan hasil SQL dengan `penuhi`). Dependensi: ./aturan, lib/kas/jadwal (sibuk). Main Functions: coba, hitungKena, pilihanData, cariCatatan, dalamBatas. Side Effects: tidak ada.
 */
import { and, eq, ne, sql, type SQL } from "drizzle-orm";
import { aturan } from "@/db/schema";
import { db } from "@/lib/db";
import type { Tx } from "@/lib/gudang/cermin";
import { baris, tolak, type Tolak } from "@/lib/hr/dasar";
import { sibuk } from "@/lib/kas/jadwal";
import { BATAS_ATURAN, KOLOM, bertemu, penuhi, samaSyarat, type IsiCatatan, type Objek, type Percobaan, type Syarat } from "./aturan";

export type Aturan = typeof aturan.$inferSelect;
type Baca = Pick<Tx, "execute">;
/** Sama dengan `baku` di ./aturan, termasuk jenis spasi yang tidak dikenal [[:space:]] di Postgres. */
const kata = (k: SQL) => sql`upper(btrim(regexp_replace(coalesce(${k}, ''), '[[:space:]\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g')))`;
/** Tanggal di salinan faktur berupa teks DD/MM/YYYY; yang bentuknya lain dianggap tidak ada. */
const tgl = (k: SQL) => sql`(CASE WHEN ${k} ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' THEN to_date(${k}, 'DD/MM/YYYY') END)`;
/** Tidak pernah di bawah nol; yang tanggalnya tidak ada tetap kosong (GREATEST mengabaikan NULL). */
const sejak = (k: SQL) => sql`(CASE WHEN ${k} IS NOT NULL THEN greatest(${k}, 0)::numeric END)`;
const NOTA = sql`s.number LIKE 'INV%' AND s.outstanding > 0.5`;
/** Nama kolomnya sama dengan KOLOM di ./aturan. Kosong (NULL) = tidak ada datanya, jadi tidak pernah kena syarat angka. */
const DATA: Record<Objek, (h: string) => SQL> = {
    toko: (h) => sql`WITH n AS (SELECT s.customer_no AS no, count(*) AS nota, sum(s.outstanding) AS piutang, max(${h}::date - ${tgl(sql`s.trans_date`)}) AS umur, max(${h}::date - ${tgl(sql`s.due_date`)}) AS lewat FROM sales_invoice s WHERE ${NOTA} GROUP BY 1),
        j AS (SELECT customer_no AS no, max(tanggal) FILTER (WHERE dpp > 0) AS akhir, sum(dpp) FILTER (WHERE tanggal > ${h}::date - 30) AS jual30, sum(dpp) FILTER (WHERE tanggal > ${h}::date - 90) AS jual90 FROM omzet_barang_hari WHERE tanggal > ${h}::date - 366 AND tanggal <= ${h}::date GROUP BY 1)
        SELECT DISTINCT ON (c."customerNo") c."customerNo" AS kunci, c.name AS nama, ${kata(sql`c."customerNo"`)} AS kode, ${kata(sql`c.branch_name`)} AS divisi, ${kata(sql`c.category_name`)} AS kategori, ${kata(sql`c.area`)} AS area,
            round(coalesce(n.piutang, 0)::numeric, 2) AS piutang, coalesce(n.nota, 0)::numeric AS nota, ${sejak(sql`n.umur`)} AS umur, CASE WHEN n.lewat > 0 THEN n.lewat::numeric END AS lewat,
            CASE WHEN c.credit_limit_enabled THEN round(c.credit_limit_amount::numeric, 2) END AS batas, CASE WHEN c.credit_limit_enabled AND c.credit_limit_amount > 0 THEN round((100 * coalesce(n.piutang, 0) / c.credit_limit_amount)::numeric, 2) END AS pakai,
            round(coalesce(j.jual30, 0), 2) AS jual30, round(coalesce(j.jual90, 0), 2) AS jual90, (${h}::date - j.akhir)::numeric AS diam
        FROM customer c LEFT JOIN n ON n.no = c."customerNo" LEFT JOIN j ON j.no = c."customerNo" WHERE NOT c.suspended ORDER BY c."customerNo", c.id DESC`,
    nota: (h) => sql`SELECT DISTINCT ON (s.number) s.number AS kunci, concat_ws(', ', s.number, nullif(s.customer_name, '')) AS nama, ${kata(sql`s.customer_no`)} AS toko, ${kata(sql`coalesce(nullif(s.cabang_faktur, ''), c.branch_name)`)} AS divisi, ${kata(sql`c.category_name`)} AS kategori, ${kata(sql`c.area`)} AS area,
            round(s.outstanding::numeric, 2) AS sisa, ${sejak(sql`(${h}::date - ${tgl(sql`s.trans_date`)})`)} AS umur, CASE WHEN ${h}::date > ${tgl(sql`s.due_date`)} THEN (${h}::date - ${tgl(sql`s.due_date`)})::numeric END AS lewat
        FROM sales_invoice s LEFT JOIN LATERAL (SELECT branch_name, category_name, area FROM customer WHERE "customerNo" = s.customer_no ORDER BY suspended, id DESC LIMIT 1) c ON true WHERE ${NOTA} ORDER BY s.number, s.id DESC`,
    barang: (h) => sql`WITH j AS (SELECT item_no AS no, max(tanggal) FILTER (WHERE qty > 0) AS akhir, sum(qty) FILTER (WHERE tanggal > ${h}::date - 30) AS jual30, sum(qty) FILTER (WHERE tanggal > ${h}::date - 90) AS jual90 FROM omzet_barang_hari WHERE tanggal > ${h}::date - 366 AND tanggal <= ${h}::date GROUP BY 1),
        g AS (SELECT item_no AS no, sum(jumlah) AS lain FROM gudang_stok GROUP BY 1)
        SELECT DISTINCT ON (i.no) i.no AS kunci, i.name AS nama, ${kata(sql`i.no`)} AS kode, ${kata(sql`b.name`)} AS divisi, round(i.quantity::numeric, 2) AS stok, round(coalesce(g.lain, 0), 2) AS lain, round(coalesce(j.jual30, 0), 2) AS jual30, round(coalesce(j.jual90, 0), 2) AS jual90,
            CASE WHEN j.jual30 > 0 THEN round(greatest(i.quantity::numeric, 0) * 30 / j.jual30, 1) END AS cukup, (${h}::date - j.akhir)::numeric AS diam
        FROM item i LEFT JOIN branch b ON b.id = i.branch_id LEFT JOIN g ON g.no = i.no LEFT JOIN j ON j.no = i.no WHERE NOT i.suspended ORDER BY i.no, i.id DESC`,
    utang: (h) => sql`SELECT u.id::text AS kunci, concat_ws(', ', u.nomor, u.pemasok) AS nama, ${kata(sql`u.pemasok`)} AS pemasok, round(u.sisa::numeric, 2) AS sisa, greatest(${h}::date - u.tanggal, 0)::numeric AS umur,
            CASE WHEN u.jatuh_tempo >= ${h}::date THEN (u.jatuh_tempo - ${h}::date)::numeric END AS tempo, CASE WHEN u.jatuh_tempo < ${h}::date THEN (${h}::date - u.jatuh_tempo)::numeric END AS lewat FROM kas_utang u WHERE u.sisa > 0.5`,
};
/** Nama kolom hanya dari KOLOM, tidak pernah dari kiriman. */
const kolom = (o: Objek, k: string) => { if (!Object.hasOwn(KOLOM[o], k)) throw new Error("Kolom aturan tidak dikenal"); return sql.raw(`o.${k}`); };
const isi = (o: Objek) => sql`jsonb_build_object(${sql.join(Object.keys(KOLOM[o]).flatMap((k) => [sql.raw(`'${k}'`), kolom(o, k)]), sql`, `)})`;
const teksArr = (x: readonly string[]) => sql`${sql.param([...x])}::text[]`;
/** NULL = tidak bisa dinilai karena datanya kosong. */
const syaratSql = (o: Objek, s: readonly Syarat[]): SQL => sql`(${sql.join(s.map((x) => { const k = kolom(o, x.kolom); return Array.isArray(x.nilai) ? (x.op === "salah" ? sql`${k} = ANY(${teksArr(x.nilai)})` : sql`${k} <> ALL(${teksArr(x.nilai)})`) : x.op === "min" ? sql`${k} >= ${x.nilai}::numeric` : x.op === "maks" ? sql`${k} <= ${x.nilai}::numeric` : sql`${k} = ${x.nilai}::numeric`; }), sql` AND `)})`;
/** Yang dikecualikan resmi pada tanggal itu (Q832). */
const kecuali = (kode: string, h: string) => sql`EXISTS (SELECT 1 FROM aturan_kecuali x WHERE x.kode = ${kode}::uuid AND x.kunci = o.kunci AND x.status = 'sah' AND ${h}::date BETWEEN x.mulai AND x.sampai)`;
/** Aturan khusus yang menggantikan aturan ini untuk catatannya (Q828). */
const khusus = (anak: readonly Pick<Aturan, "objek" | "syarat">[]) => (anak.length ? sql`(${sql.join(anak.map((a) => sql`${syaratSql(a.objek, a.syarat)} IS TRUE`), sql` OR `)})` : sql`false`);
const sah = (objek: Objek, kode: string, x: Pick<Tx, "select">) => x.select().from(aturan).where(and(eq(aturan.status, "sah"), eq(aturan.objek, objek), ne(aturan.kode, kode)));

/** Satu percobaan sekaligus, dan dihentikan bila terlalu lama, supaya tidak mengganggu yang sedang bekerja (Q844). */
export async function dalamBatas(tx: Tx, kini = Date.now()): Promise<Tolak | null> {
    const [{ boleh }] = await baris<{ boleh: boolean }>(sql`SELECT pg_try_advisory_xact_lock(hashtext('aturan_coba')) AS boleh, set_config('statement_timeout', ${sibuk(kini) ? "4000" : "15000"}, true)`, tx);
    return boleh ? null : tolak(409, "Percobaan aturan lain sedang berjalan. Coba lagi sebentar.");
}
export const kelamaan = (e: unknown): boolean => { const x = e as { code?: string; cause?: unknown } | null; return x?.code === "57014" || (x?.cause !== undefined && kelamaan(x.cause)); };
export const TERLALU_LAMA = tolak(503, "Datanya sedang ramai dibaca, jadi percobaannya dihentikan. Coba lagi beberapa menit lagi.");

type Rancangan = Pick<Aturan, "kode" | "objek" | "syarat" | "tindakan" | "mulai" | "sampai" | "contoh" | "ganti">;
/** Percobaan terhadap data hari ini: yang kena, bedanya dengan versi yang berlaku, dan aturan lain yang bertabrakan (Q830, Q848). */
export async function coba(r: Rancangan, hariIni: string, tx: Tx): Promise<Percobaan> {
    const o = r.objek, lain = (await sah(o, r.kode, tx)).filter((x) => bertemu(x, r) && (x.sampai === null || x.sampai >= hariIni)), anak = lain.filter((x) => x.ganti === r.kode), persis = lain.filter((x) => samaSyarat(x.syarat, r.syarat));
    // Dua saran untuk catatan yang sama membuat orang harus memilih sendiri; keterangan, peringatan, dan tugas boleh berdampingan.
    const lawan = r.tindakan === "saran" ? lain.filter((x) => x.tindakan === "saran" && x.ganti !== r.kode && r.ganti !== x.kode && !persis.includes(x)) : [];
    const [lama] = await tx.select().from(aturan).where(and(eq(aturan.kode, r.kode), eq(aturan.status, "sah"), sql`(${aturan.sampai} IS NULL OR ${aturan.sampai} >= ${hariIni}::date)`)).orderBy(sql`${aturan.ke} DESC`).limit(1);
    const beda = lama && lama.objek === o ? lama : null;
    const [h] = await baris<{ diperiksa: number; kena: number; kosong: number; dikecualikan: number; tambah: number; kurang: number; lawan: number[]; contoh: Percobaan["contoh"] | null }>(sql`WITH o AS MATERIALIZED (${DATA[o](hariIni)}), d AS (SELECT o.kunci, o.nama, ${syaratSql(o, r.syarat)} AS k, ${kecuali(r.kode, hariIni)} AS x, ${khusus(anak)} AS g, ${beda ? syaratSql(o, beda.syarat) : sql`NULL::boolean`} AS lama, ${lawan.length ? sql`ARRAY[${sql.join(lawan.map((l) => sql`${syaratSql(o, l.syarat)} IS TRUE`), sql`, `)}]` : sql`'{}'::boolean[]`} AS lawan, ${isi(o)} AS isi FROM o),
        e AS (SELECT *, (k IS TRUE AND NOT x AND NOT g) AS kena FROM d)
        SELECT count(*)::int AS diperiksa, count(*) FILTER (WHERE kena)::int AS kena, count(*) FILTER (WHERE k IS NULL)::int AS kosong, count(*) FILTER (WHERE k IS TRUE AND x)::int AS dikecualikan, count(*) FILTER (WHERE k IS TRUE AND lama IS NOT TRUE)::int AS tambah, count(*) FILTER (WHERE lama IS TRUE AND k IS NOT TRUE)::int AS kurang,
            ${lawan.length ? sql`ARRAY[${sql.join(lawan.map((_, i) => sql`count(*) FILTER (WHERE kena AND lawan[${sql.raw(String(i + 1))}])::int`), sql`, `)}]` : sql`'{}'::int[]`} AS lawan,
            (SELECT jsonb_agg(jsonb_build_object('kunci', kunci, 'nama', nama, 'isi', isi) ORDER BY nama, kunci) FROM (SELECT kunci, nama, isi FROM e WHERE kena ORDER BY nama, kunci LIMIT ${BATAS_ATURAN.tampil}) t) AS contoh FROM e`, tx);
    return {
        pada: new Date().toISOString(), hariIni, diperiksa: h.diperiksa, kena: h.kena, kosong: h.kosong, dikecualikan: h.dikecualikan, contoh: h.contoh ?? [], lama: beda ? { tambah: h.tambah, kurang: h.kurang } : null, salah: r.contoh.filter((c) => penuhi(r.syarat, c.isi) !== c.kena).map((c) => c.ket),
        bentrok: [...persis.map((x) => ({ nomor: x.nomor, nama: x.nama, kena: h.kena, persis: true })), ...lawan.map((x, i) => ({ nomor: x.nomor, nama: x.nama, kena: h.lawan[i], persis: false })).filter((b) => b.kena > 0)],
    };
}
export type Kena = { kunci: string; nama: string; isi: IsiCatatan };
/** Catatan yang kena hari ini, paling banyak `maks` + 1 supaya ketahuan bila lebih. */
export async function hitungKena(r: Pick<Aturan, "kode" | "objek" | "syarat">, hariIni: string, maks: number, tx: Tx): Promise<{ diperiksa: number; kena: number; rows: Kena[] }> {
    const anak = (await sah(r.objek, r.kode, tx)).filter((x) => x.ganti === r.kode && x.mulai <= hariIni && (x.sampai === null || x.sampai >= hariIni));
    const [h] = await baris<{ diperiksa: number; kena: number; rows: Kena[] | null }>(sql`WITH o AS MATERIALIZED (${DATA[r.objek](hariIni)}), k AS MATERIALIZED (SELECT o.kunci, o.nama, ${isi(r.objek)} AS isi FROM o WHERE ${syaratSql(r.objek, r.syarat)} AND NOT ${kecuali(r.kode, hariIni)} AND NOT ${khusus(anak)})
        SELECT (SELECT count(*) FROM o)::int AS diperiksa, (SELECT count(*) FROM k)::int AS kena, CASE WHEN (SELECT count(*) FROM k) <= ${maks} THEN (SELECT jsonb_agg(to_jsonb(k)) FROM k) END AS rows`, tx);
    return { diperiksa: h.diperiksa, kena: h.kena, rows: h.rows ?? [] };
}
/** Isi yang ada di data untuk kolom yang nilainya dipilih, supaya tidak salah tulis. */
export async function pilihanData(): Promise<{ divisi: string[]; kategori: string[]; area: string[]; pemasok: string[] }> {
    const [r] = await baris<{ divisi: string[]; kategori: string[]; area: string[]; pemasok: string[] }>(sql`WITH c AS (SELECT DISTINCT ${kata(sql`branch_name`)} AS divisi, ${kata(sql`category_name`)} AS kategori, ${kata(sql`area`)} AS area FROM customer WHERE NOT suspended)
        SELECT ARRAY(SELECT x FROM (SELECT divisi AS x FROM c UNION SELECT ${kata(sql`name`)} FROM branch) t WHERE x <> '' ORDER BY x) AS divisi, ARRAY(SELECT DISTINCT kategori FROM c WHERE kategori <> '' ORDER BY 1) AS kategori, ARRAY(SELECT DISTINCT area FROM c WHERE area <> '' ORDER BY 1) AS area, ARRAY(SELECT DISTINCT ${kata(sql`pemasok`)} AS p FROM kas_utang WHERE sisa > 0.5 ORDER BY 1) AS pemasok`);
    return r;
}
/** Mencari satu catatan untuk contoh atau pengecualian. `persis` = kuncinya saja. */
export const cariCatatan = (o: Objek, cari: string, hariIni: string, x: Baca = db, persis = false): Promise<Kena[]> => {
    const pola = `%${cari.replace(/[\\%_]/g, "\\$&")}%`;
    return baris<Kena>(sql`WITH o AS (${DATA[o](hariIni)}) SELECT o.kunci, o.nama, ${isi(o)} AS isi FROM o WHERE ${persis ? sql`o.kunci = ${cari}` : sql`(o.nama ILIKE ${pola} OR o.kunci ILIKE ${pola})`} ORDER BY o.nama, o.kunci LIMIT 10`, x);
};
