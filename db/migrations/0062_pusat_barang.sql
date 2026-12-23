-- =====================================================================
-- Pusat Barang (P1.2; owner Q94-Q94B, Q99-Q99A, Q155, Q160-Q160C, Q211, Q460, Q600, Q1157-Q1158).
--
--   item.upc_no        : barcode barang di Accurate (item/detail.do upcNo). NULL = belum pernah dibaca; '' = di Accurate memang kosong.
--   barang_sementara   : barang yang sudah dipesan atau datang sebelum masternya ada. Dihubungkan ke kode Accurate oleh Admin Master, tidak pernah diposting.
--   barang_kemasan     : generasi kemasan satu kode Accurate: kode principal, barcode, dan isi karton menurut tanggal berlakunya.
--   barang_ganti_nama  : rencana ganti nama; dijalankan ke Accurate sesudah kemasan lama terbukti habis. Satu rencana berjalan per barang.
--   barang_sisa_lama   : hasil cek fisik kemasan lama per gudang. Hanya bertambah.
--   barang_katalog     : kelompok komersial per barang (kategori, jenis, kanal). Tidak mengubah identitas barang.
--   barang_relasi      : hubungan antar jenis barang lintas principal, disahkan BD.
--   barang_log         : semua perubahan di modul ini, dengan isi sebelum dan sesudah. Hanya bertambah.
--
-- EXPAND saja, idempoten. Entri migrate-pg: "pusat barang". Wajib jalan SEBELUM image baru. SESUDAH 0061.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE item ADD COLUMN IF NOT EXISTS upc_no text;
CREATE TABLE IF NOT EXISTS barang_sementara (
    id             bigserial PRIMARY KEY,
    kode           text NOT NULL,
    principal      text NOT NULL,
    kode_principal text NOT NULL,
    nama           text NOT NULL,
    barcode        text NOT NULL DEFAULT '',
    satuan         text NOT NULL DEFAULT '',
    isi_karton     numeric,
    harga          numeric(18, 2),
    keterangan     text NOT NULL DEFAULT '',
    status         text NOT NULL DEFAULT 'menunggu',
    item_no        text,
    catatan        text NOT NULL DEFAULT '',
    dibuat_oleh    text NOT NULL,
    dibuat_nama    text NOT NULL,
    dibuat_pada    timestamptz NOT NULL DEFAULT now(),
    diputus_oleh   text,
    diputus_nama   text,
    diputus_pada   timestamptz,
    CONSTRAINT uq_barang_sementara_kode UNIQUE (kode),
    CONSTRAINT barang_sementara_isi CHECK (status IN ('menunggu', 'final', 'batal') AND (isi_karton IS NULL OR isi_karton > 0)
        AND (status <> 'final' OR item_no IS NOT NULL) AND (status = 'menunggu' OR diputus_oleh IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_barang_sementara_tunggu ON barang_sementara (principal, kode_principal) WHERE status = 'menunggu';
CREATE TABLE IF NOT EXISTS barang_kemasan (
    id             bigserial PRIMARY KEY,
    item_no        text NOT NULL,
    principal      text NOT NULL,
    kode_principal text NOT NULL,
    nama           text NOT NULL,
    barcode        text NOT NULL DEFAULT '',
    isi_karton     numeric,
    berlaku_sejak  date NOT NULL,
    status         text NOT NULL DEFAULT 'usulan',
    catatan        text NOT NULL DEFAULT '',
    dibuat_oleh    text NOT NULL,
    dibuat_nama    text NOT NULL,
    dibuat_pada    timestamptz NOT NULL DEFAULT now(),
    diputus_oleh   text,
    diputus_nama   text,
    diputus_pada   timestamptz,
    CONSTRAINT barang_kemasan_isi CHECK (status IN ('usulan', 'sah', 'ditolak') AND (isi_karton IS NULL OR isi_karton > 0) AND (status = 'usulan' OR diputus_oleh IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_barang_kemasan ON barang_kemasan (item_no, principal, kode_principal, berlaku_sejak) WHERE status <> 'ditolak';
CREATE TABLE IF NOT EXISTS barang_ganti_nama (
    id              bigserial PRIMARY KEY,
    item_id         bigint NOT NULL,
    item_no         text NOT NULL,
    nama_lama       text NOT NULL,
    nama_baru       text NOT NULL,
    alasan          text NOT NULL,
    status          text NOT NULL DEFAULT 'usulan',
    catatan         text NOT NULL DEFAULT '',
    hasil           jsonb,
    dibuat_oleh     text NOT NULL,
    dibuat_nama     text NOT NULL,
    dibuat_pada     timestamptz NOT NULL DEFAULT now(),
    disahkan_oleh   text,
    disahkan_nama   text,
    disahkan_pada   timestamptz,
    dijalankan_nama text,
    dijalankan_pada timestamptz,
    diubah_pada     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT barang_ganti_nama_isi CHECK (status IN ('usulan', 'menunggu_stok', 'dijalankan', 'selesai', 'periksa', 'ditolak', 'batal') AND nama_lama <> nama_baru
        AND (status IN ('usulan', 'ditolak', 'batal') OR disahkan_oleh IS NOT NULL) AND (status NOT IN ('dijalankan', 'selesai', 'periksa') OR dijalankan_pada IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_barang_ganti_nama_berjalan ON barang_ganti_nama (item_id) WHERE status IN ('usulan', 'menunggu_stok', 'dijalankan', 'periksa');
CREATE TABLE IF NOT EXISTS barang_sisa_lama (
    id       bigserial PRIMARY KEY,
    ganti_id bigint NOT NULL REFERENCES barang_ganti_nama (id),
    gudang   text NOT NULL,
    sisa     numeric NOT NULL,
    bersih   boolean NOT NULL,
    catatan  text NOT NULL DEFAULT '',
    oleh     text NOT NULL,
    nama     text NOT NULL,
    pada     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT barang_sisa_lama_isi CHECK (sisa >= 0 AND btrim(gudang) <> '')
);
CREATE INDEX IF NOT EXISTS idx_barang_sisa_lama ON barang_sisa_lama (ganti_id, id);
CREATE TABLE IF NOT EXISTS barang_katalog (
    item_no      text PRIMARY KEY,
    principal    text NOT NULL,
    merek        text NOT NULL DEFAULT '',
    kategori     text NOT NULL DEFAULT '',
    subkategori  text NOT NULL DEFAULT '',
    jenis        text NOT NULL,
    atribut      text NOT NULL DEFAULT '',
    kanal        text NOT NULL DEFAULT '',
    status       text NOT NULL DEFAULT 'usulan',
    diubah_nama  text NOT NULL,
    diubah_pada  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT barang_katalog_status CHECK (status IN ('usulan', 'sah', 'ditolak'))
);
CREATE INDEX IF NOT EXISTS idx_barang_katalog_jenis ON barang_katalog (principal, jenis);
CREATE TABLE IF NOT EXISTS barang_relasi (
    id               bigserial PRIMARY KEY,
    principal_asal   text NOT NULL,
    jenis_asal       text NOT NULL,
    principal_tujuan text NOT NULL,
    jenis_tujuan     text NOT NULL,
    hubungan         text NOT NULL,
    alasan           text NOT NULL DEFAULT '',
    status           text NOT NULL DEFAULT 'usulan',
    catatan          text NOT NULL DEFAULT '',
    diputus_nama     text,
    diputus_pada     timestamptz,
    dibuat_pada      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_barang_relasi UNIQUE (principal_asal, jenis_asal, principal_tujuan, jenis_tujuan, hubungan),
    CONSTRAINT barang_relasi_isi CHECK (hubungan IN ('pelengkap', 'pengganti', 'kategori_sama') AND status IN ('usulan', 'sah', 'ditolak') AND (status = 'usulan' OR diputus_nama IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS barang_log (
    id      bigserial PRIMARY KEY,
    bagian  text NOT NULL,
    kunci   text NOT NULL,
    aksi    text NOT NULL,
    sebelum jsonb,
    sesudah jsonb,
    alasan  text NOT NULL DEFAULT '',
    oleh    text NOT NULL,
    nama    text NOT NULL,
    pada    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_barang_log ON barang_log (bagian, kunci, id);
DO $pb$ DECLARE t text; BEGIN
  -- Fungsi milik DDL_K1A.sql; dibuat di sini hanya bila belum ada (tidak menimpa milik role lain).
  IF to_regprocedure('kasir_append_only()') IS NULL THEN
    CREATE FUNCTION kasir_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
        RAISE EXCEPTION 'K1a: % append-only — % ditolak (koreksi = baris baru)', TG_TABLE_NAME, TG_OP
            USING ERRCODE = 'restrict_violation';
    END $fn$;
  END IF;
  FOREACH t IN ARRAY ARRAY['barang_sisa_lama', 'barang_log'] LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION kasir_append_only()', t, t);
    EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only()', t, t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE DELETE, TRUNCATE ON barang_sementara, barang_kemasan, barang_ganti_nama, barang_sisa_lama, barang_katalog, barang_relasi, barang_log FROM accapi_app;
    REVOKE UPDATE ON barang_sisa_lama, barang_log FROM accapi_app;
    GRANT SELECT, INSERT, UPDATE ON barang_sementara, barang_kemasan, barang_ganti_nama, barang_katalog, barang_relasi TO accapi_app;
    GRANT SELECT, INSERT ON barang_sisa_lama, barang_log TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE barang_sementara_id_seq, barang_kemasan_id_seq, barang_ganti_nama_id_seq, barang_sisa_lama_id_seq, barang_relasi_id_seq, barang_log_id_seq TO accapi_app;
  END IF;
END $pb$;
RESET lock_timeout;
