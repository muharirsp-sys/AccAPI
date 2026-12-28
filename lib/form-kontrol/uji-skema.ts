/*
 * Tujuan: Lengkapi skema sekali-pakai uji Postgres dengan kolom kunjungan terbaru (0051, 0052, 0056–0058, 0061, 0068, 0078) yang dibaca skema Drizzle.
 * Caller: *-pg.test.ts Form Kontrol, order cabang, kasir, Supervisor Review. Dependensi: pg, db/migrations. Main Functions: pasangKunjungan.
 * Side Effects: DDL di search_path koneksi yang diberikan (skema uji). Bukan untuk produksi.
 */
import { readFile } from "node:fs/promises";
import type { Pool } from "pg";

const ada = async (pool: Pool, t: string) => (await pool.query("SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1", [t])).rowCount! > 0;
export async function pasangKunjungan(pool: Pool) {
    for (const t of ["stok_toko_kunjungan", "form_tagihan", "form_tagihan_nota", "kunjungan_susulan"]) if (!await ada(pool, t)) await pool.query(`CREATE TABLE ${t} (LIKE public.${t} INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`);
    const berkas = [...(await ada(pool, "sales_invoice") ? ["0051_cabang_faktur"] : []), "0052_tagih_pembayaran", "0056_kunjungan_stok_retur", "0057_sales_lapangan", "0058_pemulihan", ...(await ada(pool, "omzet_barang_hari") ? ["0061_kamus_kpi"] : []), "0068_pengiriman_srb", "0078_stok_retur_dicek"];
    for (const f of berkas) await pool.query(await readFile(new URL(`../../db/migrations/${f}.sql`, import.meta.url), "utf8"));
}
