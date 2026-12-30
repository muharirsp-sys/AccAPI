-- =====================================================================
-- Akun Incaso (owner 30 Des 2026: akun Incaso hanya melihat tagihan sales yang dipegangnya).
--
--   jenis 'akun' : kode = user.id, incaso = nama Incaso yang dibuka akun itu. NULL atau tanpa baris = tidak dibatasi.
--
-- Satu tabel dengan pembagiannya supaya ganti nama Incaso ikut mengubah akunnya dalam satu perintah. Hanya melonggarkan CHECK; baris lama tidak
-- berubah dan image lama tetap jalan (ia hanya membaca jenis 'sales' dan 'toko'). Entri migrate-pg: "akun incaso". Wajib jalan SEBELUM image baru.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE incaso_bagian DROP CONSTRAINT IF EXISTS incaso_bagian_jenis, ADD CONSTRAINT incaso_bagian_jenis CHECK (jenis IN ('sales', 'toko', 'akun'));
RESET lock_timeout;
