-- =====================================================================
-- Pemeriksaan kredit lintas principal (owner Q1025, Q1037, Q1038, Q1061-Q1063).
--
--   invoice_outbox.tahan_kredit : benar = orang mengajukan pemeriksaan kredit untuk order ini dan belum diputus (atau diputus ditahan). Pengirim faktur melewatinya. Kolomnya di baris
--                                 antrean sendiri supaya klaim pengirim dan pengajuan yang bersamaan saling melihat; hanya lib/kredit/db dan antrekan yang mengubahnya.
--   kredit_periksa              : satu pengajuan. order_ref '' = tanpa order (toko melapor sudah bayar). batas_asal = batas pelanggan di Accurate saat pengecualian diberikan.
--   kredit_periksa_jejak        : semua langkah, hanya bertambah.
--
-- EXPAND saja, idempoten, tidak mengubah data lama. Entri migrate-pg: "kredit periksa". Wajib jalan SEBELUM image baru.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE invoice_outbox ADD COLUMN IF NOT EXISTS tahan_kredit boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS kredit_periksa (
    id                bigserial PRIMARY KEY,
    sebab             text NOT NULL,
    status            text NOT NULL,
    customer_no       text NOT NULL,
    kode_toko         text NOT NULL,
    toko              text NOT NULL,
    divisi            text NOT NULL,
    order_ref         text NOT NULL DEFAULT '',
    nilai             numeric(18,2),
    catatan           text NOT NULL,
    bukti_ref         text NOT NULL DEFAULT '',
    bukti_nominal     numeric(18,2),
    bukti_tanggal     date,
    bukti_berkas      text,
    bukti_hasil       text,
    diajukan_oleh     text NOT NULL,
    diajukan_nama     text NOT NULL,
    diajukan_pada     timestamptz NOT NULL DEFAULT now(),
    langkah_pada      timestamptz NOT NULL DEFAULT now(),
    diperiksa_oleh    text,
    diperiksa_nama    text,
    diverifikasi_oleh text,
    diverifikasi_nama text,
    diputus_oleh      text,
    diputus_nama      text,
    diputus_pada      timestamptz,
    alasan            text NOT NULL DEFAULT '',
    pesan             text NOT NULL DEFAULT '',
    izin_nilai        numeric(18,2),
    izin_sampai       date,
    batas_asal        jsonb,
    CONSTRAINT kredit_periksa_isi CHECK (sebab IN ('lintas', 'batas', 'sudah_bayar') AND status IN ('bukti', 'verifikasi', 'putusan', 'diteruskan', 'ditahan', 'pengecualian', 'batal')
        AND btrim(catatan) <> '' AND (bukti_hasil IS NULL OR bukti_hasil IN ('cocok', 'tidak_cocok')) AND (status NOT IN ('bukti', 'verifikasi') OR sebab = 'sudah_bayar')),
    CONSTRAINT kredit_periksa_bukti CHECK (sebab <> 'sudah_bayar' OR (btrim(bukti_ref) <> '' AND bukti_nominal > 0 AND bukti_tanggal IS NOT NULL)),
    CONSTRAINT kredit_periksa_putus CHECK ((status IN ('diteruskan', 'ditahan', 'pengecualian')) = (diputus_pada IS NOT NULL)),
    CONSTRAINT kredit_periksa_izin CHECK (status <> 'pengecualian' OR (sebab <> 'lintas' AND izin_nilai > 0 AND izin_sampai IS NOT NULL AND batas_asal IS NOT NULL AND diputus_oleh <> diajukan_oleh
        AND (sebab <> 'sudah_bayar' OR bukti_hasil = 'cocok')))
);
CREATE INDEX IF NOT EXISTS idx_kredit_periksa_status ON kredit_periksa (status, langkah_pada);
CREATE INDEX IF NOT EXISTS idx_kredit_periksa_order ON kredit_periksa (order_ref) WHERE order_ref <> '';
CREATE INDEX IF NOT EXISTS idx_kredit_periksa_toko ON kredit_periksa (kode_toko);
CREATE UNIQUE INDEX IF NOT EXISTS uq_kredit_periksa_order ON kredit_periksa (order_ref) WHERE order_ref <> '' AND status IN ('bukti', 'verifikasi', 'putusan', 'ditahan');
CREATE UNIQUE INDEX IF NOT EXISTS uq_kredit_periksa_bukti ON kredit_periksa (customer_no, upper(bukti_ref)) WHERE bukti_ref <> '' AND status IN ('bukti', 'verifikasi', 'putusan', 'ditahan');
CREATE TABLE IF NOT EXISTS kredit_periksa_jejak (
    id         bigserial PRIMARY KEY,
    periksa_id bigint NOT NULL REFERENCES kredit_periksa (id),
    aksi       text NOT NULL,
    status     text NOT NULL,
    isi        text NOT NULL DEFAULT '',
    oleh       text NOT NULL,
    nama       text NOT NULL,
    pada       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kredit_periksa_jejak ON kredit_periksa_jejak (periksa_id, id);
DO $kredit$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON kredit_periksa TO accapi_app;
    GRANT SELECT, INSERT ON kredit_periksa_jejak TO accapi_app;
    REVOKE DELETE, TRUNCATE ON kredit_periksa, kredit_periksa_jejak FROM accapi_app;
    REVOKE UPDATE ON kredit_periksa_jejak FROM accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE kredit_periksa_id_seq, kredit_periksa_jejak_id_seq TO accapi_app;
  END IF;
END $kredit$;
RESET lock_timeout;
