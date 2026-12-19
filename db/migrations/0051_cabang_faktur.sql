-- =====================================================================
-- Cabang faktur sebagai kolom (Rekap Promo rentang panjang, owner 19 Des 2026).
--
--   sales_invoice + cabang_faktur: `branchName` dari detail.do (= principal pemilik faktur). Sebelumnya hanya ada di dalam raw_data
--                   (+-60 KB teks per faktur), jadi Rekap Promo membongkar raw_data SEMUA cabang demi memilih satu principal.
--                   NULL = belum diringkas (faktur lama / jawaban list.do); pembaca jatuh ke raw_data untuk baris itu.
--
-- EXPAND saja (satu kolom nullable tanpa default = katalog saja). Menjalankan ulang = tanpa perubahan. Entri migrate-pg: "cabang faktur".
-- Tanpa DATABASE_MIGRATION_URL jalankan berkas ini sebagai owner SEBELUM image: lib/sync.ts menulis kolom ini.
-- Isi ulang faktur lama: scripts/backfill-cabang-faktur.mjs.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE sales_invoice ADD COLUMN IF NOT EXISTS cabang_faktur text;
RESET lock_timeout;
