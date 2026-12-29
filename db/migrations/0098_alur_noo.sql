-- 0098: alur toko baru sampai menjadi pelanggan Accurate (owner 29 Des 2026): tahap pemeriksaan Tax, kota dan alamat KTP, pernyataan "bukan toko yang sama", siapa yang menolak di tahap mana, kode outlet.
-- EXPAND saja, idempoten. Kembaran: scripts/migrate-pg.mjs. Status lama tetap sah, jadi web versi lama tetap jalan. alamat_ktp = data pribadi.
SET lock_timeout = '5s';
ALTER TABLE noo_toko
    ADD COLUMN IF NOT EXISTS kota text,
    ADD COLUMN IF NOT EXISTS alamat_ktp text,
    ADD COLUMN IF NOT EXISTS mirip text[],
    ADD COLUMN IF NOT EXISTS alasan_beda text,
    ADD COLUMN IF NOT EXISTS pemilik_sama text[],
    ADD COLUMN IF NOT EXISTS pajak_oleh text,
    ADD COLUMN IF NOT EXISTS pajak_oleh_nama text,
    ADD COLUMN IF NOT EXISTS pajak_pada timestamptz,
    ADD COLUMN IF NOT EXISTS ditolak_tahap text,
    ADD COLUMN IF NOT EXISTS ditolak_oleh_nama text,
    ADD COLUMN IF NOT EXISTS ditolak_pada timestamptz,
    ADD COLUMN IF NOT EXISTS kode_outlet text;
CREATE UNIQUE INDEX IF NOT EXISTS idx_noo_kode_outlet ON noo_toko (kode_outlet) WHERE kode_outlet IS NOT NULL;
ALTER TABLE noo_toko DROP CONSTRAINT IF EXISTS noo_toko_status;
ALTER TABLE noo_toko ADD CONSTRAINT noo_toko_status CHECK (status IN ('menunggu_spv', 'menunggu_tax', 'disetujui', 'ditolak', 'terdaftar'));
RESET lock_timeout;
