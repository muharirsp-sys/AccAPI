-- =====================================================================
-- Kamus dan rekonsiliasi KPI (P0.6; owner Q285-Q287, Q292-Q294, Q390, Q398, Q678, Q1163-Q1166).
--
--   omzet_barang_hari.bruto : harga x jumlah sebelum potongan. NULL = tanggal itu dihitung sebelum 0061; diisi ulang jadwal malam.
--   rencana_kunjungan_hari  : jumlah toko, kunjungan terjadwal, dan target JKS per Sales per tanggal, dicatat tiap malam. Tanpa ini, mutasi
--                             rute di tengah bulan mengubah rencana tanggal yang sudah lewat.
--   kpi_pengesahan          : putusan Finance / Sales atas satu versi definisi beserta salinan isinya. Hanya bertambah.
--   kpi_terbitan            : laporan saat diterbitkan (angka dan definisinya dibekukan). Hanya bertambah.
--
-- EXPAND saja, idempoten. Entri migrate-pg: "kamus kpi". Wajib jalan SEBELUM image baru. SESUDAH 0060. Tidak menyentuh tabel insentif.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE omzet_barang_hari ADD COLUMN IF NOT EXISTS bruto numeric(18, 2);
CREATE TABLE IF NOT EXISTS rencana_kunjungan_hari (
    tanggal      date NOT NULL,
    sales_code   text NOT NULL,
    principle    text NOT NULL,
    toko         integer NOT NULL,
    terjadwal    integer NOT NULL,
    target       numeric(18, 2) NOT NULL,
    dicatat_pada timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT rencana_kunjungan_hari_pkey PRIMARY KEY (tanggal, sales_code, principle),
    CONSTRAINT rencana_kunjungan_hari_isi CHECK (toko >= 0 AND terjadwal >= 0 AND terjadwal <= toko AND target >= 0)
);
CREATE TABLE IF NOT EXISTS kpi_pengesahan (
    id        bigserial PRIMARY KEY,
    kode      text NOT NULL,
    versi     integer NOT NULL,
    keputusan text NOT NULL,
    isi       jsonb NOT NULL,
    catatan   text NOT NULL DEFAULT '',
    oleh      text NOT NULL,
    nama      text NOT NULL,
    pada      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT kpi_pengesahan_keputusan CHECK (keputusan IN ('disahkan', 'ditolak') AND (keputusan = 'disahkan' OR char_length(btrim(catatan)) >= 10))
);
CREATE INDEX IF NOT EXISTS idx_kpi_pengesahan ON kpi_pengesahan (kode, versi, id);
CREATE TABLE IF NOT EXISTS kpi_terbitan (
    id       bigserial PRIMARY KEY,
    periode  text NOT NULL,
    ke       integer NOT NULL,
    sampai   date NOT NULL,
    isi      jsonb NOT NULL,
    definisi jsonb NOT NULL,
    catatan  text NOT NULL DEFAULT '',
    oleh     text NOT NULL,
    nama     text NOT NULL,
    pada     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_kpi_terbitan UNIQUE (periode, ke),
    CONSTRAINT kpi_terbitan_isi CHECK (periode ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND ke >= 1 AND (ke = 1 OR char_length(btrim(catatan)) >= 10))
);
DO $kk$ DECLARE t text; BEGIN
  -- Fungsi milik DDL_K1A.sql; dibuat di sini hanya bila belum ada (tidak menimpa milik role lain).
  IF to_regprocedure('kasir_append_only()') IS NULL THEN
    CREATE FUNCTION kasir_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
        RAISE EXCEPTION 'K1a: % append-only — % ditolak (koreksi = baris baru)', TG_TABLE_NAME, TG_OP
            USING ERRCODE = 'restrict_violation';
    END $fn$;
  END IF;
  FOREACH t IN ARRAY ARRAY['kpi_pengesahan', 'kpi_terbitan'] LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION kasir_append_only()', t, t);
    EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only()', t, t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON kpi_pengesahan, kpi_terbitan, rencana_kunjungan_hari FROM accapi_app;
    GRANT SELECT, INSERT ON kpi_pengesahan, kpi_terbitan, rencana_kunjungan_hari TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE kpi_pengesahan_id_seq, kpi_terbitan_id_seq TO accapi_app;
  END IF;
END $kk$;
RESET lock_timeout;
