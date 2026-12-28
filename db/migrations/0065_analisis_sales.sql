-- P1.4 analisis Sales (owner Q70, Q71, Q1011, Q1169): tindakan dari temuan (tugas dan pendampingan) serta tinjauan frekuensi sesudah satu putaran JKS.
-- tindakan_sales tidak pernah dihapus: dibatalkan tetap tersimpan, putaran sebelumnya disimpan di riwayat.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS tindakan_sales (
    id             text PRIMARY KEY,
    sales_code     text NOT NULL,
    sales_name     text NOT NULL,
    principle      text NOT NULL DEFAULT '',
    jenis          text NOT NULL,
    temuan         text NOT NULL DEFAULT '',
    judul          text NOT NULL,
    bukti          text NOT NULL DEFAULT '',
    isi            text NOT NULL,
    pic_id         text NOT NULL,
    pic_nama       text NOT NULL,
    tenggat        date NOT NULL,
    tinjau_mulai   date NOT NULL,
    angka_awal     jsonb,
    angka_akhir    jsonb,
    status         text NOT NULL DEFAULT 'terbuka',
    putaran        integer NOT NULL DEFAULT 1,
    riwayat        jsonb NOT NULL DEFAULT '[]'::jsonb,
    hasil          text,
    hasil_nama     text,
    hasil_pada     timestamptz,
    putusan        text,
    catatan_tinjau text,
    ditinjau_nama  text,
    ditinjau_pada  timestamptz,
    dibuat_oleh    text NOT NULL,
    dibuat_nama    text NOT NULL,
    dibuat_pada    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT tindakan_sales_isi CHECK (jenis IN ('tugas', 'pendampingan') AND status IN ('terbuka', 'dikerjakan', 'selesai', 'dibatalkan') AND putaran >= 1 AND tinjau_mulai >= tenggat AND btrim(isi) <> ''
        AND (status <> 'dikerjakan' OR hasil IS NOT NULL) AND (status = 'selesai') = (putusan IS NOT NULL) AND (putusan IS NULL OR putusan IN ('berhasil', 'belum_berhasil')))
);
-- Satu temuan satu Sales hanya punya satu tindakan berjalan: dua SPV/SM yang menekan bersamaan tidak membuat tugas ganda.
CREATE UNIQUE INDEX IF NOT EXISTS uq_tindakan_sales_jalan ON tindakan_sales (sales_code, principle, temuan) WHERE temuan <> '' AND status IN ('terbuka', 'dikerjakan');
CREATE INDEX IF NOT EXISTS idx_tindakan_sales ON tindakan_sales (sales_code, status);
CREATE INDEX IF NOT EXISTS idx_tindakan_sales_pic ON tindakan_sales (pic_id) WHERE status = 'terbuka';
ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS diterapkan_pada date;
ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS tinjau_putusan text;
ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS tinjau_catatan text;
ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS tinjau_oleh text;
ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS tinjau_pada timestamptz;
ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS tinjau_bukti jsonb;
DO $p14$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usulan_frekuensi_tinjau' AND conrelid = 'usulan_frekuensi'::regclass) THEN
    ALTER TABLE usulan_frekuensi ADD CONSTRAINT usulan_frekuensi_tinjau CHECK (tinjau_putusan IS NULL OR (tinjau_putusan IN ('pertahankan', 'kembalikan') AND diterapkan_pada IS NOT NULL AND tinjau_pada IS NOT NULL));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE DELETE, TRUNCATE ON tindakan_sales FROM accapi_app;
    GRANT SELECT, INSERT, UPDATE ON tindakan_sales TO accapi_app;
  END IF;
END $p14$;
RESET lock_timeout;
