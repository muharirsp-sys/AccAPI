-- =====================================================================
-- Instrumen pembayaran tagih kunjungan (P0.4 Pembayaran, owner 21 Des 2026; Q113/Q1083).
--
--   ao_control_daily + tagih_pembayaran: daftar instrumen satu kunjungan (tunai, beberapa transfer beda bank, giro) dengan bank, nomor
--                   referensi, foto bukti, nomor BG + jatuh tempo. Rincian per nota tetap di tagih_nota (kini dengan id instrumen).
--                   NULL = baris sebelum P0.4; pembaca membangun instrumen dari rincian nota lama.
--
-- EXPAND saja (satu kolom nullable tanpa default = katalog saja). Menjalankan ulang = tanpa perubahan. Entri migrate-pg: "tagih pembayaran".
-- Tanpa DATABASE_MIGRATION_URL jalankan berkas ini sebagai owner SEBELUM image: lib/form-kontrol/db.ts menulis kolom ini.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS tagih_pembayaran jsonb;
RESET lock_timeout;
