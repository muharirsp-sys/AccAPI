-- =====================================================================
-- Pembagian Incaso (owner 26 Des 2026: "setiap Incaso menangani sales yang berbeda"): sales dan toko yang dipegang tiap Incaso.
--
--   jenis 'sales' : kode = sales_code. Nota di form sales itu dipegang `incaso`.
--   jenis 'toko'  : kode = kode toko JKS (tanpa akhiran divisi). Menang atas sales: toko jaringan dipegang satu Incaso, siapa pun salesnya.
--   incaso NULL   : dilepas; tidak ada baris yang dihapus.
--
-- EXPAND saja, idempoten, tidak mengubah data lama. Entri migrate-pg: "incaso_bagian". Wajib jalan SEBELUM image baru.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS incaso_bagian (
    jenis     text NOT NULL,
    kode      text NOT NULL,
    incaso    text,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT incaso_bagian_pkey PRIMARY KEY (jenis, kode),
    CONSTRAINT incaso_bagian_jenis CHECK (jenis IN ('sales', 'toko')),
    CONSTRAINT incaso_bagian_isi CHECK (btrim(kode) <> '' AND (incaso IS NULL OR btrim(incaso) <> ''))
);
DO $incaso$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON incaso_bagian TO accapi_app;
    REVOKE DELETE, TRUNCATE ON incaso_bagian FROM accapi_app;
  END IF;
END $incaso$;
RESET lock_timeout;
