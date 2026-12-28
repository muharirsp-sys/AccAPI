-- =====================================================================
-- Persetujuan promo Admin Promo -> SM -> Accounting (owner Q795A-C, Q213, Q1093).
--
--   promo_pengajuan : satu baris per versi yang diajukan. aturan = salinan beku baris promo_rule, outlet = anggota daftar yang ikut dimuat,
--                     peserta = isi semua daftar yang ditunjuk saat diajukan, simulasi = hasil simulasi saat diajukan. Yang dimuat ke gerbang
--                     faktur sesudah Accounting setuju selalu salinan ini. riwayat hanya bertambah.
--
-- EXPAND saja, idempoten. Entri migrate-pg: "promo_pengajuan". Wajib jalan SEBELUM image baru. SESUDAH 0058.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS promo_pengajuan (
    id              bigserial PRIMARY KEY,
    draft_id        text NOT NULL,
    principal       text NOT NULL,
    surat           text[] NOT NULL,
    nama_program    text NOT NULL DEFAULT '',
    versi           integer NOT NULL,
    status          text NOT NULL DEFAULT 'menunggu_sm',
    aturan          jsonb NOT NULL,
    outlet          jsonb NOT NULL DEFAULT '[]'::jsonb,
    peserta         jsonb NOT NULL DEFAULT '{}'::jsonb,
    simulasi        jsonb NOT NULL,
    sidik           text NOT NULL,
    bukti_hash      text NOT NULL,
    diajukan_oleh   text NOT NULL,
    diajukan_nama   text NOT NULL,
    diajukan_pada   timestamptz NOT NULL DEFAULT now(),
    sm_oleh         text,
    sm_nama         text,
    sm_pada         timestamptz,
    accounting_oleh text,
    accounting_nama text,
    accounting_pada timestamptz,
    riwayat         jsonb NOT NULL DEFAULT '[]'::jsonb,
    CONSTRAINT promo_pengajuan_status CHECK (status IN ('menunggu_sm', 'menunggu_accounting', 'disetujui', 'dikembalikan', 'dihentikan', 'diganti')),
    CONSTRAINT promo_pengajuan_isi CHECK (jsonb_typeof(aturan) = 'array' AND jsonb_array_length(aturan) > 0 AND jsonb_typeof(outlet) = 'array' AND jsonb_typeof(riwayat) = 'array' AND cardinality(surat) > 0 AND versi > 0),
    CONSTRAINT promo_pengajuan_sm CHECK ((sm_oleh IS NULL) = (sm_pada IS NULL) AND sm_oleh <> diajukan_oleh AND (status <> 'menunggu_accounting' OR sm_oleh IS NOT NULL)),
    CONSTRAINT promo_pengajuan_accounting CHECK ((accounting_oleh IS NULL) = (accounting_pada IS NULL) AND accounting_oleh <> diajukan_oleh AND accounting_oleh <> sm_oleh),
    CONSTRAINT promo_pengajuan_disetujui CHECK (status NOT IN ('disetujui', 'dihentikan') OR (sm_oleh IS NOT NULL AND accounting_oleh IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_promo_pengajuan_draft ON promo_pengajuan (draft_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_promo_pengajuan_status ON promo_pengajuan (status, principal);
DO $pp$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE DELETE, TRUNCATE ON promo_pengajuan FROM accapi_app;
    GRANT SELECT, INSERT, UPDATE ON promo_pengajuan TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE promo_pengajuan_id_seq TO accapi_app;
  END IF;
END $pp$;
RESET lock_timeout;
