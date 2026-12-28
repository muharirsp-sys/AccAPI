-- 0091: pusat aturan (owner Q824-Q833, Q845-Q852). EXPAND saja, idempoten. Kembaran: scripts/migrate-pg.mjs, db/schema.ts.
-- aturan: satu baris tiap versi; `kode` mengikat versi-versi satu aturan. aturan_kena: yang sedang kena; kolom ditangani dikosongkan lagi bila catatan yang sama kena lagi sesudah beres.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS aturan (
    id            uuid PRIMARY KEY,
    kode          uuid NOT NULL,
    ke            integer NOT NULL,
    nomor         text NOT NULL,
    nama          text NOT NULL,
    kelompok      text NOT NULL,
    objek         text NOT NULL,
    syarat        jsonb NOT NULL,
    tindakan      text NOT NULL,
    pesan         text NOT NULL,
    sumber_jenis  text NOT NULL,
    sumber_ket    text NOT NULL,
    pemilik_id    text NOT NULL,
    pemilik_nama  text NOT NULL,
    penerima_id   text,
    penerima_nama text,
    mulai         date NOT NULL,
    sampai        date,
    potong_id     uuid,
    sampai_semula date,
    contoh        jsonb NOT NULL DEFAULT '[]',
    boleh_kecuali boolean NOT NULL DEFAULT false,
    boleh_ganti   boolean NOT NULL DEFAULT false,
    ganti         uuid,
    ubah_ket      text NOT NULL DEFAULT '',
    coba          jsonb,
    status        text NOT NULL DEFAULT 'draf',
    catatan       text NOT NULL DEFAULT '',
    oleh_id       text NOT NULL,
    oleh_nama     text NOT NULL,
    dibuat_pada   timestamptz NOT NULL,
    diajukan_pada timestamptz,
    diputus_id    text,
    diputus_nama  text,
    diputus_pada  timestamptz,
    henti_nama    text,
    henti_ket     text NOT NULL DEFAULT '',
    henti_pada    timestamptz,
    jalan         jsonb,
    versi         integer NOT NULL DEFAULT 1,
    CONSTRAINT aturan_sah CHECK (
        ke > 0 AND btrim(nama) <> '' AND btrim(pesan) <> '' AND btrim(sumber_ket) <> '' AND jsonb_typeof(syarat) = 'array' AND jsonb_array_length(syarat) > 0 AND jsonb_typeof(contoh) = 'array'
        AND objek IN ('toko', 'nota', 'barang', 'utang') AND tindakan IN ('info', 'saran', 'ingat', 'tugas') AND sumber_jenis IN ('surat', 'sop', 'keputusan', 'kontrak', 'tertulis', 'kebijakan')
        AND (tindakan = 'tugas') = (penerima_id IS NOT NULL) AND (penerima_id IS NULL) = (penerima_nama IS NULL) AND (sampai IS NULL OR sampai >= mulai) AND ganti IS DISTINCT FROM kode
        AND status IN ('draf', 'ajukan', 'sah', 'henti', 'batal') AND (status NOT IN ('ajukan', 'sah') OR (coba IS NOT NULL AND diajukan_pada IS NOT NULL))
        AND (status <> 'sah' OR (diputus_pada IS NOT NULL AND diputus_id <> oleh_id)) AND (status = 'henti') = (henti_pada IS NOT NULL) AND (status = 'henti') = (btrim(henti_ket) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_aturan_versi ON aturan (kode, ke);
CREATE UNIQUE INDEX IF NOT EXISTS uq_aturan_nomor ON aturan (nomor, ke);
CREATE UNIQUE INDEX IF NOT EXISTS uq_aturan_rancangan ON aturan (kode) WHERE status IN ('draf', 'ajukan');
CREATE INDEX IF NOT EXISTS idx_aturan_status ON aturan (status, mulai);

CREATE TABLE IF NOT EXISTS aturan_kecuali (
    id           uuid PRIMARY KEY,
    kode         uuid NOT NULL,
    kunci        text NOT NULL,
    nama         text NOT NULL,
    alasan       text NOT NULL,
    bukti        text NOT NULL,
    mulai        date NOT NULL,
    sampai       date NOT NULL,
    status       text NOT NULL DEFAULT 'usul',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    diputus_id   text,
    diputus_nama text,
    diputus_pada timestamptz,
    catatan      text NOT NULL DEFAULT '',
    versi        integer NOT NULL DEFAULT 1,
    CONSTRAINT aturan_kecuali_sah CHECK (
        btrim(kunci) <> '' AND btrim(alasan) <> '' AND btrim(bukti) <> '' AND sampai >= mulai AND status IN ('usul', 'sah', 'tolak', 'cabut')
        AND (status IN ('usul', 'cabut') OR diputus_pada IS NOT NULL) AND (status <> 'sah' OR diputus_id <> oleh_id))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_aturan_kecuali_usul ON aturan_kecuali (kode, kunci) WHERE status = 'usul';
CREATE INDEX IF NOT EXISTS idx_aturan_kecuali_kode ON aturan_kecuali (kode, status);

CREATE TABLE IF NOT EXISTS aturan_kena (
    kode           uuid NOT NULL,
    kunci          text NOT NULL,
    aturan_id      uuid NOT NULL REFERENCES aturan(id),
    objek          text NOT NULL,
    nama           text NOT NULL,
    isi            jsonb NOT NULL,
    sejak          timestamptz NOT NULL,
    hilang_pada    timestamptz,
    ditangani_id   text,
    ditangani_nama text,
    ditangani_ket  text NOT NULL DEFAULT '',
    ditangani_pada timestamptz,
    PRIMARY KEY (kode, kunci),
    CONSTRAINT aturan_kena_sah CHECK ((ditangani_pada IS NULL) = (ditangani_id IS NULL) AND (ditangani_pada IS NULL) = (btrim(ditangani_ket) = ''))
);
CREATE INDEX IF NOT EXISTS idx_aturan_kena_catatan ON aturan_kena (objek, kunci) WHERE hilang_pada IS NULL;
CREATE INDEX IF NOT EXISTS idx_aturan_kena_versi ON aturan_kena (aturan_id);

DO $aturan$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON aturan, aturan_kecuali, aturan_kena TO accapi_app;
    REVOKE DELETE, TRUNCATE ON aturan, aturan_kecuali, aturan_kena FROM accapi_app;
  END IF;
END $aturan$;
RESET lock_timeout;
