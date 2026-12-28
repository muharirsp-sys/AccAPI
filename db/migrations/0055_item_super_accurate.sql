-- =====================================================================
-- Item Super dihitung dari Accurate (owner 22 Des 2026: "item dengan kontribusi 80% dari total omzet per channel ... GT, MT dan Office, per
-- principal, by sales, 6 bulan terakhir, setiap bulan bisa berubah").
--
--   omzet_barang_hari  : ringkasan faktur INV per tanggal × cabang (principal) × salesman × pelanggan × barang. TURUNAN dari sales_invoice:
--                        satu tanggal selalu diganti utuh (lib/form-kontrol/omzet-barang.ts), jadi boleh DELETE.
--   omzet_hari_status  : kapan satu tanggal dihitung + jumlah faktur saat itu + sidik isinya (jumlah, DPP, rincian, salesman): beda = hitung ulang.
--   item_super.channel : OFFICE ditambahkan (akun salesman OFFICE_… + toko NKA). NKA tetap sah supaya image lama jalan selama deploy;
--                        baris NKA lama hilang saat hitungan pertama mengganti seluruh daftar. Rollback sesudah itu: toko NKA tanpa saran.
--
-- Idempoten. Entri migrate-pg: "item super dari accurate". Wajib jalan SEBELUM image baru. SESUDAH 0054.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS omzet_barang_hari (
    tanggal     date NOT NULL,
    cabang      text NOT NULL,
    salesman_id bigint NOT NULL,
    customer_no text NOT NULL,
    item_no     text NOT NULL,
    dpp         numeric(18,2) NOT NULL,
    qty         numeric NOT NULL,
    faktur      integer NOT NULL,
    CONSTRAINT omzet_barang_hari_pkey PRIMARY KEY (tanggal, cabang, salesman_id, customer_no, item_no)
);
CREATE INDEX IF NOT EXISTS idx_obh_toko ON omzet_barang_hari (customer_no, tanggal);
CREATE TABLE IF NOT EXISTS omzet_hari_status (
    tanggal       date PRIMARY KEY,
    faktur        integer NOT NULL,
    tanpa_rincian integer NOT NULL,
    sidik         text NOT NULL,
    dihitung_pada timestamptz NOT NULL
);
DO $is$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE CASE WHEN conrelid = 'item_super'::regclass AND conname = 'item_super_channel'
      THEN pg_get_constraintdef(oid) LIKE '%OFFICE%' END) THEN
    ALTER TABLE item_super DROP CONSTRAINT IF EXISTS item_super_channel;
    ALTER TABLE item_super ADD CONSTRAINT item_super_channel CHECK (channel IN ('GT', 'MT', 'NKA', 'OFFICE'));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE TRUNCATE ON omzet_barang_hari, omzet_hari_status FROM accapi_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON omzet_barang_hari, omzet_hari_status TO accapi_app;
  END IF;
END $is$;
RESET lock_timeout;
