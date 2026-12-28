-- =====================================================================
-- Kasir tiga sumber, setoran per kejadian, kasus selisih (P0.4 tahap 3, owner 22 Des 2026; Q119-Q124, Q1086-Q1088).
--
--   kasir_setoran.rincian          : semua kejadian setoran orang itu hari itu (waktu, petugas, metode, bank, nominal, form, bukti, BG).
--                                    NULL = baris sebelum 0053 (pembaca membangun satu kejadian dari kolom lama). Kolom total + CHECK lama tetap.
--   kasir_selisih_catatan.laporan  : angka laporan Sales saat dijelaskan (NULL = tanpa laporan).
--   kasir_kasus + kasir_kasus_event: kasus bernomor KASUS-2026-00001 + riwayatnya. APPEND-ONLY (trigger + REVOKE); status kasus = ada tidaknya
--                                    event selesai / selesai_otomatis (paling banyak satu per kasus, indeks unik).
--
-- EXPAND saja, idempoten, tidak menyentuh data. Entri migrate-pg: "kasir tiga sumber". Tanpa DATABASE_MIGRATION_URL jalankan berkas ini sebagai
-- owner SEBELUM image: lib/kasir/hari.ts membaca dan menulis kolom/tabel ini. SESUDAH 0032 dan DDL_K1A.sql.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE kasir_setoran ADD COLUMN IF NOT EXISTS rincian jsonb;
ALTER TABLE kasir_selisih_catatan ADD COLUMN IF NOT EXISTS laporan numeric(18,2);
CREATE TABLE IF NOT EXISTS kasir_kasus (
    id            bigserial PRIMARY KEY,
    nomor         text NOT NULL,
    tanggal       date NOT NULL,
    database_id   text NOT NULL,
    orang         text NOT NULL,
    pelunasan_id  bigint,
    jenis         text NOT NULL,
    nominal       numeric(18,2) NOT NULL,
    pic           text NOT NULL,
    rincian       jsonb NOT NULL,
    dibuat_oleh   text NOT NULL,
    dibuat_pada   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_kasir_kasus_nomor UNIQUE (nomor),
    CONSTRAINT kasir_kasus_nomor CHECK (nomor ~ '^KASUS-[0-9]{4}-[0-9]{5,}$'),
    CONSTRAINT kasir_kasus_jenis CHECK (jenis IN ('selisih_setoran', 'posting_terlambat', 'metode_beda', 'tak_teralokasi')
        AND (jenis = 'tak_teralokasi') = (pelunasan_id IS NOT NULL)),
    CONSTRAINT kasir_kasus_pic CHECK (pic IN ('incaso', 'finance')),
    CONSTRAINT kasir_kasus_isi CHECK (nominal <> 0 AND btrim(database_id) <> '' AND btrim(dibuat_oleh) <> '' AND jsonb_typeof(rincian) = 'object')
);
CREATE INDEX IF NOT EXISTS idx_kasir_kasus_hari ON kasir_kasus (database_id, tanggal);
CREATE TABLE IF NOT EXISTS kasir_kasus_event (
    id        bigserial PRIMARY KEY,
    kasus_id  bigint NOT NULL,
    jenis     text NOT NULL,
    alasan    text NOT NULL,
    oleh      text NOT NULL,
    pada      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT kasir_kasus_event_kasus_fk FOREIGN KEY (kasus_id) REFERENCES kasir_kasus (id),
    CONSTRAINT kasir_kasus_event_jenis CHECK (jenis IN ('catatan', 'selesai', 'selesai_otomatis')),
    CONSTRAINT kasir_kasus_event_alasan CHECK (char_length(btrim(alasan)) >= 15 AND btrim(oleh) <> '')
);
CREATE INDEX IF NOT EXISTS idx_kasir_kasus_event_kasus ON kasir_kasus_event (kasus_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_kasir_kasus_event_selesai ON kasir_kasus_event (kasus_id) WHERE jenis <> 'catatan';
DO $k3$ DECLARE t text; BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'kasir_setoran'::regclass AND conname = 'kasir_setoran_rincian') THEN
    ALTER TABLE kasir_setoran ADD CONSTRAINT kasir_setoran_rincian CHECK (rincian IS NULL OR jsonb_typeof(rincian) = 'array');
  END IF;
  -- Fungsi milik DDL_K1A.sql; dibuat di sini hanya bila belum ada (tidak menimpa milik role lain).
  IF to_regprocedure('kasir_append_only()') IS NULL THEN
    CREATE FUNCTION kasir_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
        RAISE EXCEPTION 'K1a: % append-only — % ditolak (koreksi = baris baru)', TG_TABLE_NAME, TG_OP
            USING ERRCODE = 'restrict_violation';
    END $fn$;
  END IF;
  FOREACH t IN ARRAY ARRAY['kasir_kasus', 'kasir_kasus_event'] LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION kasir_append_only()', t, t);
    EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only()', t, t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON kasir_kasus, kasir_kasus_event FROM accapi_app;
    GRANT SELECT, INSERT ON kasir_kasus, kasir_kasus_event TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE kasir_kasus_id_seq, kasir_kasus_event_id_seq TO accapi_app;
  END IF;
END $k3$;
RESET lock_timeout;
