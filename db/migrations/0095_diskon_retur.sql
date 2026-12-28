-- 0095: diskon rupiah dan keterangan tiap retur (owner 28 Des 2026). EXPAND saja, idempoten.
-- Kembaran: scripts/migrate-pg.mjs. NULL = retur dibaca sebelum keduanya disimpan; lib/form-kontrol/omzet-segar membacanya ulang dari Accurate di belakang layar.
SET lock_timeout = '5s';
ALTER TABLE retur_barang ADD COLUMN IF NOT EXISTS diskon double precision;
ALTER TABLE retur_barang ADD COLUMN IF NOT EXISTS keterangan text;
RESET lock_timeout;
