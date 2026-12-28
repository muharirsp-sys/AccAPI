-- =====================================================================
-- Kewajiban program per toko (owner Q1092, Q217, Q1018).
--
--   program_toko         : satu program: jenis, surat, periode, yang harus dilakukan toko, dan bukti yang diminta.
--   program_toko_peserta : toko yang ikut. Yang dikeluarkan ditandai, tidak dihapus.
--   program_toko_bukti   : bukti per toko per masa ('' = sekali, 'YYYY-MM' = tiap bulan) dan hasil pemeriksaannya.
--   program_toko_event   : riwayat, hanya bertambah.
--   retur_barang         : barang tiap retur Accurate (sales_return hanya menyimpan totalnya). `total` = nilai retur saat barangnya dibaca; berbeda = baca lagi.
--
-- EXPAND saja, idempoten. Entri migrate-pg: "program_toko". Wajib jalan SEBELUM image baru. SESUDAH 0071.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS program_toko (
    id               uuid PRIMARY KEY,
    nomor            text NOT NULL,
    jenis            text NOT NULL,
    principal        text NOT NULL,
    surat            text NOT NULL,
    nama             text NOT NULL,
    kewajiban        text NOT NULL,
    manfaat          text NOT NULL DEFAULT '',
    bukti_minta      text NOT NULL DEFAULT '',
    tiap_bulan       boolean NOT NULL DEFAULT false,
    dari             date NOT NULL,
    sampai           date NOT NULL,
    target           numeric(18, 2),
    satuan           text,
    barang           text[] NOT NULL DEFAULT '{}',
    dibuat_id        text NOT NULL,
    dibuat_nama      text NOT NULL,
    dibuat_pada      timestamptz NOT NULL,
    dihentikan_pada  timestamptz,
    dihentikan_nama  text,
    dihentikan_sebab text NOT NULL DEFAULT '',
    CONSTRAINT uq_program_toko_nomor UNIQUE (nomor),
    CONSTRAINT program_toko_isi CHECK (nomor ~ '^PRG-[0-9]{4}-[0-9]{5,}$' AND jenis IN ('display', 'listing', 'pembelian', 'sewa', 'event') AND btrim(principal) <> '' AND btrim(surat) <> '' AND btrim(nama) <> '' AND btrim(kewajiban) <> ''),
    CONSTRAINT program_toko_masa CHECK (sampai >= dari AND sampai - dari <= 400),
    CONSTRAINT program_toko_target CHECK (CASE WHEN jenis = 'pembelian' THEN coalesce(target > 0, false) AND coalesce(satuan IN ('RP', 'KRT', 'PCS'), false) AND NOT tiap_bulan ELSE target IS NULL AND satuan IS NULL AND btrim(bukti_minta) <> '' END),
    CONSTRAINT program_toko_henti CHECK ((dihentikan_pada IS NULL) = (dihentikan_nama IS NULL) AND (dihentikan_pada IS NULL OR btrim(dihentikan_sebab) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_program_toko_masa ON program_toko (principal, sampai);
CREATE TABLE IF NOT EXISTS program_toko_peserta (
    program_id       uuid NOT NULL REFERENCES program_toko (id),
    kode_toko        text NOT NULL,
    nama             text NOT NULL,
    ditambah_pada    timestamptz NOT NULL,
    dikeluarkan_pada timestamptz,
    CONSTRAINT program_toko_peserta_pkey PRIMARY KEY (program_id, kode_toko),
    CONSTRAINT program_toko_peserta_isi CHECK (btrim(kode_toko) <> '' AND btrim(nama) <> '')
);
CREATE INDEX IF NOT EXISTS idx_program_toko_peserta ON program_toko_peserta (kode_toko) WHERE dikeluarkan_pada IS NULL;
CREATE TABLE IF NOT EXISTS program_toko_bukti (
    id            uuid PRIMARY KEY,
    program_id    uuid NOT NULL,
    kode_toko     text NOT NULL,
    masa          text NOT NULL DEFAULT '',
    status        text NOT NULL DEFAULT 'menunggu',
    foto_url      text NOT NULL,
    sidik         text NOT NULL,
    mirip         text NOT NULL DEFAULT '',
    keterangan    text NOT NULL DEFAULT '',
    sumber        text NOT NULL,
    sales_code    text,
    dikirim_id    text NOT NULL,
    dikirim_nama  text NOT NULL,
    dikirim_pada  timestamptz NOT NULL,
    diperiksa_id   text,
    diperiksa_nama text,
    diperiksa_pada timestamptz,
    alasan        text NOT NULL DEFAULT '',
    CONSTRAINT fk_program_toko_bukti FOREIGN KEY (program_id, kode_toko) REFERENCES program_toko_peserta (program_id, kode_toko),
    CONSTRAINT uq_program_toko_foto UNIQUE (foto_url),
    CONSTRAINT program_toko_bukti_isi CHECK (masa ~ '^([0-9]{4}-(0[1-9]|1[0-2]))?$' AND sidik ~ '^[0-9a-f]{16}$' AND sumber IN ('kunjungan', 'kantor') AND status IN ('menunggu', 'diterima', 'ditolak')),
    CONSTRAINT program_toko_bukti_periksa CHECK ((status = 'menunggu') = (diperiksa_pada IS NULL) AND (diperiksa_pada IS NULL) = (diperiksa_id IS NULL) AND (diperiksa_id IS NULL OR diperiksa_id <> dikirim_id) AND (status <> 'ditolak' OR btrim(alasan) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_program_toko_bukti ON program_toko_bukti (program_id, kode_toko, masa) WHERE status <> 'ditolak';
CREATE TABLE IF NOT EXISTS program_toko_event (
    id         bigserial PRIMARY KEY,
    program_id uuid NOT NULL REFERENCES program_toko (id),
    kode_toko  text NOT NULL DEFAULT '',
    aksi       text NOT NULL,
    isi        text NOT NULL DEFAULT '',
    oleh       text NOT NULL,
    nama       text NOT NULL,
    pada       timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS retur_barang (
    retur_id     bigint PRIMARY KEY,
    total        double precision NOT NULL,
    barang       jsonb NOT NULL,
    diambil_pada timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT retur_barang_isi CHECK (jsonb_typeof(barang) = 'array')
);
DO $pt$ BEGIN
  IF to_regprocedure('kasir_append_only()') IS NOT NULL THEN
    CREATE OR REPLACE TRIGGER trg_program_toko_event_append_only BEFORE UPDATE OR DELETE ON program_toko_event FOR EACH ROW EXECUTE FUNCTION kasir_append_only();
    CREATE OR REPLACE TRIGGER trg_program_toko_event_no_truncate BEFORE TRUNCATE ON program_toko_event FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only();
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON program_toko, program_toko_peserta, program_toko_bukti TO accapi_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON retur_barang TO accapi_app;
    GRANT SELECT, INSERT ON program_toko_event TO accapi_app;
    REVOKE DELETE, TRUNCATE ON program_toko, program_toko_peserta, program_toko_bukti, program_toko_event FROM accapi_app;
    REVOKE UPDATE ON program_toko_event FROM accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE program_toko_event_id_seq TO accapi_app;
  END IF;
END $pt$;
CREATE INDEX IF NOT EXISTS idx_program_toko_event ON program_toko_event (program_id, id);
RESET lock_timeout;
