-- =====================================================================
-- Daftar giro (P0.4 tahap 4A, owner 22 Des 2026; Q113, Q1088).
--
--   kasir_pelunasan.cheque_no / cheque_date : nomor dan tanggal cek dari Accurate (hanya BANK_CHEQUE). NULL = belum dibaca ulang; pembaca
--                                             membacanya lagi sendiri (lib/kasir/baca-pelunasan.ts cache()).
--   giro_event                              : penandaan status per LEMBAR giro (disetor, cair, ditolak, batal). APPEND-ONLY (trigger + REVOKE);
--                                             status = lipatan event (lib/kasir/giro.ts statusGiro). `lembar` = isi lembar saat ditandai.
--   kasir_kasus.jenis                       : + giro_ditolak.
--
-- EXPAND saja, idempoten, tidak mengubah data. Entri migrate-pg: "daftar giro". Wajib jalan SEBELUM image baru. SESUDAH 0053.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE kasir_pelunasan ADD COLUMN IF NOT EXISTS cheque_no text;
ALTER TABLE kasir_pelunasan ADD COLUMN IF NOT EXISTS cheque_date date;
CREATE TABLE IF NOT EXISTS giro_event (
    id       bigserial PRIMARY KEY,
    kunci    text NOT NULL,
    jenis    text NOT NULL,
    tanggal  date NOT NULL,
    bank     text,
    alasan   text,
    lembar   jsonb NOT NULL,
    oleh     text NOT NULL,
    pada     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT giro_event_jenis CHECK (jenis IN ('disetor', 'cair', 'ditolak', 'batal') AND (jenis = 'disetor') = (bank IS NOT NULL)),
    CONSTRAINT giro_event_alasan CHECK (jenis NOT IN ('ditolak', 'batal') OR char_length(btrim(coalesce(alasan, ''))) >= 15),
    CONSTRAINT giro_event_isi CHECK (btrim(kunci) <> '' AND btrim(oleh) <> '' AND jsonb_typeof(lembar) = 'object')
);
DO $g4$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE CASE WHEN conrelid = 'kasir_kasus'::regclass AND conname = 'kasir_kasus_jenis'
      THEN pg_get_constraintdef(oid) LIKE '%giro_ditolak%' END) THEN
    ALTER TABLE kasir_kasus DROP CONSTRAINT IF EXISTS kasir_kasus_jenis;
    ALTER TABLE kasir_kasus ADD CONSTRAINT kasir_kasus_jenis CHECK (jenis IN ('selisih_setoran', 'posting_terlambat', 'metode_beda', 'tak_teralokasi',
        'giro_ditolak') AND (jenis = 'tak_teralokasi') = (pelunasan_id IS NOT NULL));
  END IF;
  CREATE OR REPLACE TRIGGER trg_giro_event_append_only BEFORE UPDATE OR DELETE ON giro_event FOR EACH ROW EXECUTE FUNCTION kasir_append_only();
  CREATE OR REPLACE TRIGGER trg_giro_event_no_truncate BEFORE TRUNCATE ON giro_event FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only();
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON giro_event FROM accapi_app;
    GRANT SELECT, INSERT ON giro_event TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE giro_event_id_seq TO accapi_app;
  END IF;
END $g4$;
RESET lock_timeout;
