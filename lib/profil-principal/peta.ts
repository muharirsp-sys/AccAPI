/*
 * Tujuan: Satu pengenal principal untuk semua data (owner Q248): barang Accurate dari dua huruf awal kodenya (alias kode_master_barang di Data Principal), pemasok dan nama JKS dari pencocokan nama.
 *   Barang yang awalannya tidak terdaftar memakai pemasok LPB terakhirnya. Nama yang cocok dengan dua principal tidak ditebak.
 * Caller: ./hitung, ./lihat, lib/dana/{cermin,db}. Uji: ./profil-pg.test.ts. Dependensi: lib/principal/laporan (susunRegistri, klasifikasiNama), tabel principal, principal_variant, principal_alias, gudang_lpb.
 * Main Functions: muatPeta, milikSql. Side Effects: DB read.
 */
import { sql } from "drizzle-orm";
import { baris } from "@/lib/gudang/db";
import { klasifikasiNama, susunRegistri } from "@/lib/principal/laporan";
import { normalisasiPrincipal } from "@/lib/principal/normalisasi";

export type PrincipalIni = { code: string; nama: string; aktif: boolean };
export type Peta = { principal: Map<string, PrincipalIni>; /** Nama bebas (pemasok, JKS) -> kode principal; null = tidak dikenal atau cocok dengan lebih dari satu. */ kode: (nama: string) => string | null; /** Nama pemasok LPB -> kode, untuk milikSql. */ pemasok: Record<string, string> };
export async function muatPeta(): Promise<Peta> {
    const [p, v, a, lpb] = await Promise.all([
        baris<{ code: string; name: string; isActive: boolean }>(sql`SELECT code, name, is_active AS "isActive" FROM principal ORDER BY name`),
        baris<{ code: string; variantKey: string; name: string | null; isActive: boolean }>(sql`SELECT p.code, v.variant_key AS "variantKey", v.name, v.is_active AS "isActive" FROM principal_variant v JOIN principal p ON p.id = v.principal_id`),
        baris<{ code: string; variantKey: string | null; aliasNorm: string; aliasAsli: string; jenis: string; sumber: string }>(sql`SELECT p.code, a.variant_key AS "variantKey", a.alias_norm AS "aliasNorm", a.alias_asli AS "aliasAsli", a.jenis, a.sumber FROM principal_alias a JOIN principal p ON p.id = a.principal_id`),
        baris<{ n: string }>(sql`SELECT DISTINCT pemasok AS n FROM gudang_lpb WHERE pemasok <> ''`)]);
    // Nama resmi di Data Principal ikut dikenali walaupun tidak ditulis lagi sebagai nama lain.
    const punya = new Set(a.map((x) => x.aliasNorm)), resmi = p.map((x) => ({ code: x.code, variantKey: null, aliasNorm: normalisasiPrincipal(x.name), aliasAsli: x.name, jenis: "nama", sumber: "nama_resmi" })).filter((x) => !punya.has(x.aliasNorm));
    const reg = susunRegistri({ principal: { ok: true, rows: p }, principalVariant: { ok: true, rows: v }, principalAlias: { ok: true, rows: [...a, ...resmi] } }), principal = new Map(p.map((x) => [x.code, { code: x.code, nama: x.name, aktif: x.isActive }])), ingat = new Map<string, string | null>();
    const kode = (nama: string) => {
        const n = nama.trim();
        if (!ingat.has(n)) { const h = klasifikasiNama(n, reg); ingat.set(n, h.status === "matched" && principal.has(h.target!.code) ? h.target!.code : null); }
        return ingat.get(n)!;
    };
    return { principal, kode, pemasok: Object.fromEntries(lpb.flatMap((x) => { const k = kode(x.n); return k ? [[x.n, k]] : []; })) };
}
/** CTE `milik(item_no, principal)`: pemilik tiap barang Accurate. */
export const milikSql = (peta: Pick<Peta, "pemasok">) => sql`awalan AS (SELECT DISTINCT ON (1) upper(btrim(a.alias_asli)) AS k, p.code FROM principal_alias a JOIN principal p ON p.id = a.principal_id WHERE a.jenis = 'kode_master_barang' ORDER BY 1, p.is_active DESC, p.code),
    vendor AS (SELECT key AS pemasok, value AS code FROM jsonb_each_text(${JSON.stringify(peta.pemasok)}::jsonb)),
    akhir AS (SELECT DISTINCT ON (g.item_no) g.item_no, v.code FROM gudang_lpb g JOIN vendor v ON v.pemasok = g.pemasok ORDER BY g.item_no, g.tanggal DESC, g.lpb_id DESC),
    milik AS MATERIALIZED (SELECT i.no AS item_no, i.name AS nama, coalesce(w.code, l.code) AS principal, i.quantity FROM item i LEFT JOIN awalan w ON w.k = upper(left(btrim(i.no), 2)) LEFT JOIN akhir l ON l.item_no = i.no WHERE coalesce(w.code, l.code) IS NOT NULL)`;
