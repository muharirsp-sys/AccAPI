-- =====================================================================
-- Penutupan harian bertingkat (P0.4 tahap 4B, owner Q124, Q125, Q277, Q580, Q581, Q584, Q1090).
--
--   tutup_hari_event : kejadian per tanggal per bagian (sales, kasir, incaso, finance, accounting). APPEND-ONLY (trigger + REVOKE); status bagian dihitung
--                      dari kejadian terakhir + angka hari itu (lib/kasir/tutup-hari.ts). `isi` = keadaan saat itu, pembanding "berubah sejak selesai".
--                      Penutupan Kasir sendiri tetap di kasir_hari_event; di sini Kasir hanya mengajukan permintaan buka kembali.
--
--   idx_ao_date      : daftar hari membaca kunjungan per tanggal untuk semua Sales.
--
-- EXPAND saja, idempoten, tidak mengubah data lama. Entri migrate-pg: "tutup hari bertingkat". Wajib jalan SEBELUM image baru. SESUDAH 0054.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS tutup_hari_event (
    id       bigserial PRIMARY KEY,
    tanggal  date NOT NULL,
    bagian   text NOT NULL,
    jenis    text NOT NULL,
    alasan   text,
    isi      jsonb,
    oleh     text NOT NULL,
    pada     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT tutup_hari_event_jenis CHECK (bagian IN ('sales', 'kasir', 'incaso', 'finance', 'accounting') AND jenis IN ('selesai', 'ajukan', 'setuju', 'tolak', 'buka')
        AND (bagian <> 'kasir' OR jenis IN ('ajukan', 'tolak'))),
    CONSTRAINT tutup_hari_event_alasan CHECK (jenis IN ('selesai', 'setuju') OR char_length(btrim(coalesce(alasan, ''))) >= 15),
    CONSTRAINT tutup_hari_event_isi CHECK (btrim(oleh) <> '' AND (jenis IN ('selesai', 'ajukan', 'setuju')) = (isi IS NOT NULL) AND (isi IS NULL OR jsonb_typeof(isi) = 'object')),
    CONSTRAINT tutup_hari_event_tuntas CHECK (jenis <> 'selesai' OR coalesce(isi @? '$.syarat[0]' AND NOT isi @? '$.syarat[*].jumlah ? (@ != 0)', false))
);
CREATE INDEX IF NOT EXISTS idx_tutup_hari_event ON tutup_hari_event (tanggal, id);
-- Kunjungan satu tanggal untuk semua Sales; indeks yang ada diawali sales_code.
CREATE INDEX IF NOT EXISTS idx_ao_date ON ao_control_daily (date);
DO $t4b$ BEGIN
  CREATE OR REPLACE TRIGGER trg_tutup_hari_event_append_only BEFORE UPDATE OR DELETE ON tutup_hari_event FOR EACH ROW EXECUTE FUNCTION kasir_append_only();
  CREATE OR REPLACE TRIGGER trg_tutup_hari_event_no_truncate BEFORE TRUNCATE ON tutup_hari_event FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only();
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON tutup_hari_event FROM accapi_app;
    GRANT SELECT, INSERT ON tutup_hari_event TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE tutup_hari_event_id_seq TO accapi_app;
  END IF;
END $t4b$;
RESET lock_timeout;
