/*
 * Tujuan: Stok yang dicatat Sales jauh di atas pembelian tokonya diperiksa SPV (owner 26 Des 2026): bisa salah isi, atau barang dari pihak lain yang kelak diminta retur tanpa riwayat.
 * Caller: app/api/form-kontrol/tindak-lanjut/route.ts. Uji: ./stok-pg.test.ts.
 * Dependensi: ./stok-db (satuanBarang), ./saran-stok; tabel stok_toko_kunjungan, ao_control_daily, item, sales_profile, jks_master.
 * Main Functions: stokPerluDicek, periksaStok. Side Effects: UPDATE stok_toko_kunjungan.cek_*. Tidak menulis Accurate dan tidak mengubah stok yang dicatat Sales.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { stokTokoKunjungan as T } from "@/db/schema";
import { CEK_STOK, tambahHari, teksJumlah, type HasilCekStok } from "./saran-stok";
import { satuanBarang } from "./stok-db";

export type StokDicek = { id: string; salesCode: string; salesName: string; custCode: string; custName: string; principle: string; tanggal: string; namaBarang: string; diisi: string; /** null = tidak tercatat membeli. */ terbanyak: string | null };
type Baris = Omit<StokDicek, "diisi" | "terbanyak"> & { stok: number; maks: number; satuan: string; u: (string | null)[]; r: (number | null)[] };
/** Yang belum diperiksa, 60 hari terakhir, dalam cakupan pembaca (null = semua). Baris yang sudah tidak ada di simpanan terakhir kunjungannya tidak ikut. */
export async function stokPerluDicek(kode: string[] | null, hariIni: string): Promise<StokDicek[]> {
    if (kode?.length === 0) return [];
    const rows = (await db.execute(sql`SELECT t.id, t.sales_code AS "salesCode", coalesce((SELECT s.sales_name FROM sales_profile s WHERE s.sales_code = t.sales_code LIMIT 1), t.sales_code) AS "salesName", t.cust_code AS "custCode",
            coalesce((SELECT j.cust_name FROM jks_master j WHERE j.cust_code = t.cust_code LIMIT 1), t.cust_code) AS "custName", t.principle, t.tanggal, t.nama_barang AS "namaBarang", t.stok::float8 AS stok, t.maks_bulan::float8 AS maks, t.satuan,
            ARRAY[i.unit2_name, i.unit3_name, i.unit4_name, i.unit5_name] AS u, ARRAY[i.ratio2, i.ratio3, i.ratio4, i.ratio5]::float8[] AS r
        FROM stok_toko_kunjungan t JOIN ao_control_daily a ON a.sales_code = t.sales_code AND a.cust_code = t.cust_code AND a.principle = t.principle AND a.date = t.tanggal AND a.stok_dicatat_pada = t.diperbarui_pada
        LEFT JOIN item i ON i.no = t.kode_barang
        WHERE t.maks_bulan IS NOT NULL AND t.cek_pada IS NULL AND t.tanggal >= ${tambahHari(hariIni, -60)} AND ${kode === null ? sql`true` : sql`t.sales_code = ANY(${sql.param(kode)}::text[])`}
        ORDER BY t.tanggal DESC, "custName", t.nama_barang LIMIT 300`)).rows as Baris[];
    return rows.map(({ stok, maks, satuan, u, r, ...x }) => { const s = satuanBarang({ u1: satuan, u, r }); return { ...x, diisi: teksJumlah(stok, s), terbanyak: maks > 0 ? teksJumlah(maks, s) : null }; });
}

/** Sekali per jumlah yang dicatat. `kode` = cakupan pemeriksa (null = semua); yang mengisi tidak memeriksa isiannya sendiri. */
export async function periksaStok(p: { id: string; hasil: string; catatan: string; oleh: string; nama: string; kode: string[] | null }): Promise<{ galat: { status: number; kode: string; error: string } } | { id: string }> {
    const tolak = (status: number, kode: string, error: string) => ({ galat: { status, kode, error } }), catatan = p.catatan.trim().slice(0, 300);
    if (!CEK_STOK.some((x) => x.kode === p.hasil)) return tolak(400, "INPUT_TIDAK_VALID", "Pilih hasil pemeriksaannya.");
    if (p.hasil === "memang_ada" && catatan.length < 5) return tolak(400, "CATATAN_KOSONG", "Tulis dari mana barangnya (minimal 5 huruf).");
    const [b] = await db.select({ sales: T.salesCode, oleh: T.dibuatOleh }).from(T).where(eq(T.id, p.id));
    if (!b || (p.kode !== null && !p.kode.includes(b.sales))) return tolak(404, "TIDAK_ADA", "Catatan stok ini tidak ditemukan. Muat ulang layar.");
    if (b.oleh === p.oleh) return tolak(403, "PEMERIKSA_SAMA", "Stok yang Anda isi sendiri diperiksa orang lain.");
    const [r] = await db.update(T).set({ cekHasil: p.hasil as HasilCekStok, cekCatatan: catatan || null, cekOleh: p.oleh, cekNama: p.nama, cekPada: new Date() })
        .where(and(eq(T.id, p.id), sql`${T.maksBulan} IS NOT NULL AND ${T.cekPada} IS NULL`)).returning({ id: T.id });
    return r ?? tolak(409, "SUDAH_DIPERIKSA", "Stok ini sudah diperiksa. Muat ulang layar.");
}
