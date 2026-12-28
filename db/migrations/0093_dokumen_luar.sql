-- 0093 dokumen untuk pihak luar dan tanda tangan (owner Q743, Q801). EXPAND saja, bisa diulang.
--   Kunci tautan dan kodenya tidak disimpan, hanya sidiknya. Catatan pembukaan dan persetujuan hanya bisa ditambah. dokumen_tautan_halaman = gambar turunan, dibuang saat tautannya ditutup.
SET lock_timeout = '5s';
ALTER TABLE dokumen_berkas ADD COLUMN IF NOT EXISTS tanda jsonb;

CREATE TABLE IF NOT EXISTS dokumen_tautan (
    id         uuid PRIMARY KEY,
    dokumen_id uuid NOT NULL REFERENCES dokumen(id),
    sidik      text NOT NULL,
    kode_sidik text NOT NULL,
    penerima   text NOT NULL,
    kontak     text NOT NULL DEFAULT '',
    unduh      boolean NOT NULL DEFAULT false,
    minta      boolean NOT NULL DEFAULT false,
    sampai     timestamptz NOT NULL,
    halaman    integer NOT NULL DEFAULT 0,
    salah      integer NOT NULL DEFAULT 0,
    oleh_id    text NOT NULL,
    oleh_nama  text NOT NULL,
    pada       timestamptz NOT NULL,
    cabut_nama text,
    cabut_pada timestamptz,
    cabut_ket  text NOT NULL DEFAULT '',
    CONSTRAINT dokumen_tautan_isi CHECK (sidik ~ '^[0-9a-f]{64}$' AND kode_sidik ~ '^[0-9a-f]{64}$' AND btrim(penerima) <> '' AND sampai > pada AND sampai <= pada + interval '31 days' AND halaman >= 0 AND salah >= 0 AND (cabut_pada IS NULL) = (cabut_nama IS NULL) AND (cabut_pada IS NULL OR btrim(cabut_ket) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_tautan_sidik ON dokumen_tautan (sidik);
CREATE INDEX IF NOT EXISTS idx_dokumen_tautan_dokumen ON dokumen_tautan (dokumen_id);

CREATE TABLE IF NOT EXISTS dokumen_tautan_halaman (
    tautan_id uuid NOT NULL REFERENCES dokumen_tautan(id),
    urut      integer NOT NULL,
    isi       bytea NOT NULL,
    CONSTRAINT dokumen_tautan_halaman_pk PRIMARY KEY (tautan_id, urut)
);

CREATE TABLE IF NOT EXISTS dokumen_tautan_catat (
    id        uuid PRIMARY KEY,
    tautan_id uuid NOT NULL REFERENCES dokumen_tautan(id),
    jenis     text NOT NULL,
    alamat    text NOT NULL DEFAULT '',
    perangkat text NOT NULL DEFAULT '',
    pada      timestamptz NOT NULL,
    CONSTRAINT dokumen_tautan_catat_isi CHECK (jenis IN ('buka', 'unduh', 'salah', 'setuju'))
);
CREATE INDEX IF NOT EXISTS idx_dokumen_tautan_catat ON dokumen_tautan_catat (tautan_id, pada);

-- Satu baris = satu orang menyetujui satu berkas: lewat akunnya (sandi diminta lagi) atau lewat tautan.
CREATE TABLE IF NOT EXISTS dokumen_setuju (
    id         uuid PRIMARY KEY,
    dokumen_id uuid NOT NULL REFERENCES dokumen(id),
    sidik      text NOT NULL,
    user_id    text,
    tautan_id  uuid REFERENCES dokumen_tautan(id),
    nama       text NOT NULL,
    jabatan    text NOT NULL DEFAULT '',
    pernyataan text NOT NULL,
    alamat     text NOT NULL DEFAULT '',
    perangkat  text NOT NULL DEFAULT '',
    pada       timestamptz NOT NULL,
    CONSTRAINT dokumen_setuju_isi CHECK (num_nonnulls(user_id, tautan_id) = 1 AND sidik ~ '^[0-9a-f]{64}$' AND btrim(nama) <> '' AND btrim(pernyataan) <> '')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_setuju_akun ON dokumen_setuju (dokumen_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_setuju_tautan ON dokumen_setuju (tautan_id) WHERE tautan_id IS NOT NULL;

DO $luar$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON dokumen_tautan TO accapi_app;
    GRANT SELECT, INSERT, DELETE ON dokumen_tautan_halaman TO accapi_app;
    GRANT SELECT, INSERT ON dokumen_tautan_catat, dokumen_setuju TO accapi_app;
    REVOKE DELETE, TRUNCATE ON dokumen_tautan, dokumen_tautan_catat, dokumen_setuju FROM accapi_app;
    REVOKE UPDATE ON dokumen_tautan_halaman, dokumen_tautan_catat, dokumen_setuju FROM accapi_app;
    REVOKE TRUNCATE ON dokumen_tautan_halaman FROM accapi_app;
  END IF;
END $luar$;
RESET lock_timeout;
