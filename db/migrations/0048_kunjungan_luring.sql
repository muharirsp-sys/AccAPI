-- =====================================================================
-- Mode luring kunjungan Form Kontrol (owner 12 Des 2026).
--
--   ao_control_daily + checkin_terkirim_at, checkout_terkirim_at (timestamp, sama dengan checkin_at): jam SERVER saat check-in / check-out
--                      yang diisi tanpa sinyal akhirnya terkirim. NULL = terkirim langsung. Untuk kiriman luring checkin_at / checkout_at =
--                      jam perangkat saat diisi (sah bila tanggal WITA = tanggal kunjungan dan tidak di masa depan), sehingga durasi
--                      kunjungan tetap benar; kolom ini menandai kiriman tertunda untuk SPV.
--
-- EXPAND saja (dua kolom nullable tanpa default = katalog saja). Menjalankan ulang = tanpa perubahan. Entri migrate-pg: "kunjungan luring".
-- Tanpa DATABASE_MIGRATION_URL jalankan berkas ini sebagai owner SEBELUM image.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS checkin_terkirim_at timestamp;
ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS checkout_terkirim_at timestamp;
RESET lock_timeout;
