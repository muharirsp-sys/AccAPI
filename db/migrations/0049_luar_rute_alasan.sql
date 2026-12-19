-- =====================================================================
-- Alasan kunjungan luar rute (owner 19 Des 2026).
--
--   kunjungan_luar_rute + alasan (kode ALASAN_LUAR_RUTE di lib/form-kontrol/constants.ts), alasan_catatan (tulisan salesman, wajib bila
--                         alasan = LAINNYA). NULL = baris sebelum aturan ini dan kunjungan toko baru (NOO).
--
-- EXPAND saja (dua kolom nullable tanpa default = katalog saja). Menjalankan ulang = tanpa perubahan. Entri migrate-pg: "alasan luar rute".
-- Tanpa DATABASE_MIGRATION_URL jalankan berkas ini sebagai owner SEBELUM image.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE kunjungan_luar_rute ADD COLUMN IF NOT EXISTS alasan text;
ALTER TABLE kunjungan_luar_rute ADD COLUMN IF NOT EXISTS alasan_catatan text;
RESET lock_timeout;
