-- =====================================================================
-- Materi jualan yang sah untuk menjawab keberatan toko (owner Q61).
--
--   materi_jualan : satu jawaban per principal, sumbernya, dan masa berlakunya. Isinya tidak pernah diubah: perbaikan = materi baru yang menggantikan yang lama
--                   (`mengganti`), dan baru dibaca Sales sesudah disahkan orang lain. Riwayat keputusan ada di kontrol_audit_log (entity 'materi_jualan').
--
-- EXPAND saja, idempoten. Entri migrate-pg: "materi_jualan". Wajib jalan SEBELUM image baru. SESUDAH 0072.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS materi_jualan (
    id           uuid PRIMARY KEY,
    principal    text NOT NULL,
    keberatan    text[] NOT NULL,
    judul        text NOT NULL,
    isi          text NOT NULL,
    sumber       text NOT NULL,
    dari         date NOT NULL,
    sampai       date,
    mengganti    uuid REFERENCES materi_jualan (id),
    status       text NOT NULL DEFAULT 'menunggu',
    dibuat_id    text NOT NULL,
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    diputus_id   text,
    diputus_nama text,
    diputus_pada timestamptz,
    alasan       text NOT NULL DEFAULT '',
    CONSTRAINT materi_jualan_isi CHECK (btrim(principal) <> '' AND btrim(judul) <> '' AND btrim(isi) <> '' AND btrim(sumber) <> '' AND cardinality(keberatan) > 0 AND status IN ('menunggu', 'berlaku', 'ditolak', 'dicabut')),
    CONSTRAINT materi_jualan_masa CHECK (sampai IS NULL OR sampai >= dari),
    CONSTRAINT materi_jualan_putus CHECK ((status = 'menunggu') = (diputus_id IS NULL) AND (diputus_id IS NULL) = (diputus_pada IS NULL) AND (status NOT IN ('berlaku', 'ditolak') OR diputus_id <> dibuat_id) AND (status NOT IN ('ditolak', 'dicabut') OR btrim(alasan) <> ''))
);
DO $mj$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON materi_jualan TO accapi_app;
    REVOKE DELETE, TRUNCATE ON materi_jualan FROM accapi_app;
  END IF;
END $mj$;
CREATE INDEX IF NOT EXISTS idx_materi_jualan ON materi_jualan (principal, status);
RESET lock_timeout;
