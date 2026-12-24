-- =====================================================================
-- Stok yang bisa dipesan (owner Q168, Q169, Q326, Q1023, Q1064, Q1065).
--
--   stok_so     : cermin baris Sales Order Accurate yang BELUM difakturkan (satuan dasar). Accurate tidak mengurangi stok gudang dengan SO, jadi pengurangannya
--                 dihitung di sini. Turunan: diisi webhook SALES_ORDER dan pencocokan terjadwal, boleh dibuang dan dibaca ulang.
--   stok_tahan  : jumlah yang ditahan orang untuk satu barang (pemeriksaan atau cadangan). Dilepas, bukan dihapus.
--   stok_lepas  : dokumen order yang alokasinya dilepas sebelum masa berlakunya habis (aktif = false: pelepasannya dibatalkan). Dokumennya sendiri tidak berubah.
--   stok_kurang : barang yang diminta toko tetapi stoknya kurang, beserta penyelesaian yang dipilih. Satu baris per baris order. kunci = satu isian formulir, dibuat layar;
--                 order_ref '' = tanpa order atau hasil kirimnya belum pasti, dan hanya catatan itu yang diganti (dihapus lalu ditulis lagi) oleh kiriman ulangnya.
--   stok_kosong : rentang waktu barang laku kosong di gudang utama (selesai NULL = masih kosong). Tidak bisa disusun ulang dari data lain.
--
-- EXPAND saja, idempoten, tidak mengubah data lama. Entri migrate-pg: "stok bisa dipesan". Wajib jalan SEBELUM image baru. SESUDAH 0055.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS stok_so (
    so_id         bigint NOT NULL,
    baris_id      bigint NOT NULL,
    so_no         text NOT NULL,
    tanggal       date NOT NULL,
    customer_no   text NOT NULL DEFAULT '',
    toko          text NOT NULL DEFAULT '',
    item_no       text NOT NULL,
    gudang        text NOT NULL DEFAULT '',
    sisa          numeric(18,4) NOT NULL,
    dibaca_pada   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT stok_so_pkey PRIMARY KEY (so_id, baris_id),
    CONSTRAINT stok_so_sisa CHECK (sisa > 0)
);
CREATE INDEX IF NOT EXISTS idx_stok_so_barang ON stok_so (item_no);
CREATE TABLE IF NOT EXISTS stok_tahan (
    id             bigserial PRIMARY KEY,
    item_no        text NOT NULL,
    jenis          text NOT NULL,
    jumlah         numeric(18,4) NOT NULL,
    alasan         text NOT NULL,
    sampai         date,
    dibuat_oleh    text NOT NULL,
    dibuat_nama    text NOT NULL,
    dibuat_pada    timestamptz NOT NULL DEFAULT now(),
    dilepas_nama   text,
    dilepas_alasan text,
    dilepas_pada   timestamptz,
    CONSTRAINT stok_tahan_isi CHECK (jenis IN ('pemeriksaan', 'cadangan') AND jumlah > 0 AND btrim(alasan) <> '' AND (dilepas_pada IS NULL) = (dilepas_nama IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_stok_tahan_aktif ON stok_tahan (item_no) WHERE dilepas_pada IS NULL;
CREATE TABLE IF NOT EXISTS stok_lepas (
    dokumen text PRIMARY KEY,
    nomor   text NOT NULL,
    aktif   boolean NOT NULL DEFAULT true,
    alasan  text NOT NULL,
    oleh    text NOT NULL,
    nama    text NOT NULL,
    pada    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT stok_lepas_isi CHECK (btrim(dokumen) <> '' AND btrim(alasan) <> '')
);
CREATE TABLE IF NOT EXISTS stok_kurang (
    id            bigserial PRIMARY KEY,
    kunci         text NOT NULL,
    baris         integer NOT NULL,
    item_no       text NOT NULL,
    nama_barang   text NOT NULL,
    branch_id     bigint NOT NULL,
    customer_no   text NOT NULL,
    toko          text NOT NULL,
    pesan         numeric(18,4) NOT NULL,
    kurang        numeric(18,4) NOT NULL,
    harga         numeric(18,6),
    pilihan       text NOT NULL,
    ganti_item    text,
    order_ref     text NOT NULL DEFAULT '',
    status        text NOT NULL DEFAULT 'terbuka',
    dibuat_oleh   text NOT NULL,
    dibuat_nama   text NOT NULL,
    dibuat_pada   timestamptz NOT NULL DEFAULT now(),
    ditutup_nama  text,
    ditutup_pada  timestamptz,
    catatan       text NOT NULL DEFAULT '',
    CONSTRAINT stok_kurang_sekali UNIQUE (kunci, customer_no, order_ref, baris),
    CONSTRAINT stok_kurang_isi CHECK (pesan > 0 AND kurang > 0 AND kurang <= pesan AND (harga IS NULL OR harga > 0) AND pilihan IN ('tunggu', 'gudang', 'menyusul', 'batal', 'ganti')
        AND status IN ('terbuka', 'dipenuhi', 'batal', 'diganti') AND (status = 'terbuka') = (ditutup_pada IS NULL) AND (pilihan <> 'ganti' OR ganti_item IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_stok_kurang_status ON stok_kurang (status, dibuat_pada);
CREATE TABLE IF NOT EXISTS stok_kosong (
    item_no text NOT NULL,
    mulai   timestamptz NOT NULL DEFAULT now(),
    selesai timestamptz,
    CONSTRAINT stok_kosong_pkey PRIMARY KEY (item_no, mulai),
    CONSTRAINT stok_kosong_urut CHECK (selesai IS NULL OR selesai >= mulai)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stok_kosong_terbuka ON stok_kosong (item_no) WHERE selesai IS NULL;
DO $stok$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON stok_so, stok_kurang TO accapi_app;
    GRANT SELECT, INSERT, UPDATE ON stok_tahan, stok_lepas, stok_kosong TO accapi_app;
    REVOKE DELETE, TRUNCATE ON stok_tahan, stok_lepas, stok_kosong FROM accapi_app;
    REVOKE TRUNCATE ON stok_so, stok_kurang FROM accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE stok_tahan_id_seq, stok_kurang_id_seq TO accapi_app;
  END IF;
END $stok$;
RESET lock_timeout;
