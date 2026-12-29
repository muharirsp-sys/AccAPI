-- 0096: awalan nama barang tiap master (Master Barang) dan nomor telepon toko yang dikonfirmasi Sales saat kunjungan (owner 29 Des 2026). EXPAND saja, idempoten.
-- Kembaran: scripts/migrate-pg.mjs. toko_telepon hanya bertambah: nomor yang berlaku = baris terakhir yang bernomor, baris lamanya tetap menjadi riwayat.
SET lock_timeout = '5s';
ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS awalan text NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS toko_telepon (
    id         uuid PRIMARY KEY,
    kode_toko  text NOT NULL,
    cust_code  text NOT NULL,
    sales_code text NOT NULL,
    principle  text NOT NULL,
    tanggal    date NOT NULL,
    status     text NOT NULL,
    nomor      text,
    alasan     text,
    oleh       text NOT NULL,
    oleh_nama  text NOT NULL,
    pada       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT toko_telepon_isi CHECK (
        (status IN ('benar', 'ganti', 'baru') AND nomor IS NOT NULL AND nomor ~ '^0[1-9][0-9]{7,11}$' AND alasan IS NULL)
        OR (status = 'belum' AND nomor IS NULL AND alasan IS NOT NULL AND alasan IN ('pemilik_tidak_ada', 'tidak_mau', 'tidak_punya')))
);
CREATE INDEX IF NOT EXISTS idx_toko_telepon ON toko_telepon (kode_toko, pada DESC);
DO $telepon$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT ON toko_telepon TO accapi_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON toko_telepon FROM accapi_app;
  END IF;
END $telepon$;
RESET lock_timeout;
