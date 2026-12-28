-- 0079: Riwayat penjualan dan retur dari sistem sebelum Accurate, untuk hitungan sisa retur (owner 26 Des 2026). EXPAND saja, bisa diulang.
--   Satu baris = satu toko (kode dasar tanpa akhiran divisi) dan satu barang Accurate. faktur = [[nomor, tanggal, jumlah], …] dalam satuan terkecil Accurate, urut tanggal.
--   diretur = retur sistem lama atas faktur itu, tidak pernah lebih dari pembeliannya. principle = divisi barangnya di Accurate.
--   Diisi sekali dari berkas owner oleh pemilik basis data; aplikasi hanya membaca. Kosong = hitungan memakai data Accurate saja.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS riwayat_lama (
    cust_code text NOT NULL,
    item_no   text NOT NULL,
    principle text NOT NULL,
    faktur    json NOT NULL,
    diretur   numeric(16,4) NOT NULL DEFAULT 0,
    PRIMARY KEY (cust_code, item_no),
    CONSTRAINT riwayat_lama_isi CHECK (json_typeof(faktur) = 'array' AND diretur >= 0)
);
DO $rl$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON riwayat_lama FROM accapi_app;
    GRANT SELECT ON riwayat_lama TO accapi_app;
  END IF;
END $rl$;
RESET lock_timeout;
