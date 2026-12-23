-- P1.6 Pelanggan 360 (owner Q10, Q63-Q67, Q1157-Q1162): kelompok toko yang sudah disahkan petugas, catatan lapangan, dan pengusul peluang jual.
-- toko_grup TIDAK menggabungkan kode, piutang, atau izin: hanya mencatat bahwa kode toko (tanpa akhiran divisi) dengan nama-nama ini satu toko fisik.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS toko_grup (
    kode_toko text PRIMARY KEY,
    keputusan text NOT NULL,
    nama_sah  text[] NOT NULL,
    catatan   text NOT NULL DEFAULT '',
    oleh      text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT toko_grup_isi CHECK (keputusan IN ('satu_toko', 'beda_toko') AND btrim(kode_toko) <> '' AND (keputusan = 'beda_toko' OR cardinality(nama_sah) > 0))
);
CREATE TABLE IF NOT EXISTS toko_catatan (
    id           bigserial PRIMARY KEY,
    kode_toko    text NOT NULL,
    customer_no  text NOT NULL,
    jenis        text NOT NULL,
    isi          text NOT NULL,
    sumber       text NOT NULL,
    status       text NOT NULL DEFAULT 'aktif',
    oleh         text NOT NULL,
    oleh_nama    text NOT NULL,
    dibuat_pada  timestamptz NOT NULL DEFAULT now(),
    ditarik_nama text,
    ditarik_pada timestamptz,
    CONSTRAINT toko_catatan_isi CHECK (jenis IN ('jam_kunjungan', 'hari_terima', 'jadwal_pesan', 'kemasan', 'produk_dicari', 'kendala_kirim', 'kesepakatan', 'lainnya')
        AND sumber IN ('kunjungan', 'pemilik', 'telepon', 'lainnya') AND status IN ('aktif', 'ditarik') AND (status = 'aktif') = (ditarik_pada IS NULL) AND char_length(btrim(isi)) BETWEEN 5 AND 300)
);
CREATE INDEX IF NOT EXISTS idx_toko_catatan ON toko_catatan (kode_toko, id);
-- Pengusul peluang (Q1161): yang menemukan toko diakui; hak omzet dan insentif tetap mengikuti faktur.
ALTER TABLE peluang_jual ADD COLUMN IF NOT EXISTS pengusul text;
ALTER TABLE peluang_jual ADD COLUMN IF NOT EXISTS pengusul_nama text;
ALTER TABLE peluang_jual ADD COLUMN IF NOT EXISTS usulan text;
DO $p360$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE DELETE, TRUNCATE ON toko_grup, toko_catatan FROM accapi_app;
    GRANT SELECT, INSERT, UPDATE ON toko_grup, toko_catatan TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE toko_catatan_id_seq TO accapi_app;
  END IF;
END $p360$;
RESET lock_timeout;
