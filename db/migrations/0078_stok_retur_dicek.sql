-- 0078: Stok yang tidak masuk akal diperiksa SPV, dan hitungan sisa barang yang boleh diretur (owner 26 Des 2026). EXPAND saja, bisa diulang.
--   stok_toko_kunjungan : maks_bulan = pembelian terbanyak toko dalam 30 hari, diisi hanya bila stok yang dicatat jauh di atasnya; cek_* = hasil pemeriksaan SPV.
--   retur_kunjungan     : hitung = pengambilan, yang sudah diretur, dan fakturnya pada saat diajukan. NULL = permintaan sebelum perubahan ini.
SET lock_timeout = '5s';
ALTER TABLE stok_toko_kunjungan
    ADD COLUMN IF NOT EXISTS maks_bulan numeric(14,2),
    ADD COLUMN IF NOT EXISTS cek_hasil text,
    ADD COLUMN IF NOT EXISTS cek_catatan text,
    ADD COLUMN IF NOT EXISTS cek_oleh text,
    ADD COLUMN IF NOT EXISTS cek_nama text,
    ADD COLUMN IF NOT EXISTS cek_pada timestamptz;
ALTER TABLE stok_toko_kunjungan DROP CONSTRAINT IF EXISTS stok_toko_kunjungan_cek, ADD CONSTRAINT stok_toko_kunjungan_cek
    CHECK ((cek_hasil IS NULL AND cek_oleh IS NULL AND cek_pada IS NULL) OR (cek_hasil IN ('memang_ada', 'salah_isi') AND maks_bulan IS NOT NULL AND cek_oleh IS NOT NULL AND cek_pada IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_stok_toko_kunjungan_cek ON stok_toko_kunjungan (sales_code, tanggal) WHERE maks_bulan IS NOT NULL AND cek_pada IS NULL;
ALTER TABLE retur_kunjungan ADD COLUMN IF NOT EXISTS hitung jsonb;
RESET lock_timeout;
