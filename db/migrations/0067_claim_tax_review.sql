-- =====================================================================
-- Pemeriksaan Tax untuk klaim (owner 6 Nov 2026; Grill-Me Q236 dan Q237, audit A49).
--
--   claim_tax_review : satu baris per kejadian per berkas klaim. Tiap pengiriman ke Tax = versi baru dengan potret isinya (nilai, jenis, pihak); keputusan Tax
--                      menunjuk versi itu. APPEND-ONLY (trigger + REVOKE), jadi versi lama tidak pernah ditimpa. Tahap berkas dihitung dari kejadian terakhir
--                      + isi berkas sekarang (lib/claim-workflow/tax.ts), tidak disimpan.
--                      claim_submission_id tanpa FK: berkas asal dihapus saat dua berkas digabung, riwayat Tax-nya tetap.
--
-- EXPAND saja, idempoten, tidak mengubah data lama. Entri migrate-pg: "pemeriksaan tax klaim". Wajib jalan SEBELUM image baru. SESUDAH 0029 (kasir_append_only).
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS claim_tax_review (
    id                   bigserial PRIMARY KEY,
    claim_workflow_id    text NOT NULL REFERENCES claim_workflow (id),
    claim_submission_id  text NOT NULL,
    versi                integer NOT NULL,
    jenis                text NOT NULL,
    sidik                text NOT NULL,
    isi                  jsonb,
    catatan              text,
    oleh                 text NOT NULL,
    oleh_nama            text,
    pada                 timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT claim_tax_review_jenis CHECK (jenis IN ('kirim', 'setujui', 'kembalikan') AND versi >= 1),
    CONSTRAINT claim_tax_review_isi CHECK ((jenis = 'kirim') = (isi IS NOT NULL) AND (isi IS NULL OR coalesce(isi @? '$.items[0]', false))),
    CONSTRAINT claim_tax_review_catatan CHECK (jenis <> 'kembalikan' OR btrim(coalesce(catatan, '')) <> ''),
    CONSTRAINT claim_tax_review_pelaku CHECK (btrim(oleh) <> '' AND btrim(sidik) <> '')
);
CREATE INDEX IF NOT EXISTS idx_claim_tax_review_workflow ON claim_tax_review (claim_workflow_id, id);
-- Satu versi = satu pengiriman dan paling banyak satu keputusan (dua klik bersamaan: yang kedua ditolak).
CREATE UNIQUE INDEX IF NOT EXISTS uq_claim_tax_review_kirim ON claim_tax_review (claim_submission_id, versi) WHERE jenis = 'kirim';
CREATE UNIQUE INDEX IF NOT EXISTS uq_claim_tax_review_putusan ON claim_tax_review (claim_submission_id, versi) WHERE jenis <> 'kirim';
DO $tax$ BEGIN
  CREATE OR REPLACE TRIGGER trg_claim_tax_review_append_only BEFORE UPDATE OR DELETE ON claim_tax_review FOR EACH ROW EXECUTE FUNCTION kasir_append_only();
  CREATE OR REPLACE TRIGGER trg_claim_tax_review_no_truncate BEFORE TRUNCATE ON claim_tax_review FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only();
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON claim_tax_review FROM accapi_app;
    GRANT SELECT, INSERT ON claim_tax_review TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE claim_tax_review_id_seq TO accapi_app;
  END IF;
END $tax$;
RESET lock_timeout;
