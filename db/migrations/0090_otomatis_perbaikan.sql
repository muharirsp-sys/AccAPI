-- 0090: pekerjaan otomatis dan usulan perbaikan (owner Q834-Q843, Q854-Q863). EXPAND saja, idempoten. Kembaran: scripts/migrate-pg.mjs, db/schema.ts.
-- otomatis_hari ditulis pekerjaannya sendiri lewat lib/otomatis/catat; satu baris per pekerjaan per tanggal WITA.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS otomatis_hari (
    kode          text NOT NULL,
    tanggal       date NOT NULL,
    berhasil      integer NOT NULL DEFAULT 0,
    gagal         integer NOT NULL DEFAULT 0,
    dijeda        integer NOT NULL DEFAULT 0,
    berhasil_pada timestamptz,
    gagal_pada    timestamptz,
    dijeda_pada   timestamptz,
    mati          boolean NOT NULL DEFAULT false,
    sebab         text NOT NULL DEFAULT '',
    lama_ms       integer NOT NULL DEFAULT 0,
    PRIMARY KEY (kode, tanggal),
    CONSTRAINT otomatis_hari_sah CHECK (berhasil >= 0 AND gagal >= 0 AND dijeda >= 0 AND lama_ms >= 0 AND length(sebab) <= 300)
);

CREATE TABLE IF NOT EXISTS otomatis_atur (
    kode         text PRIMARY KEY,
    pemilik_id   text,
    pemilik_nama text,
    pic_id       text,
    pic_nama     text,
    jeda_sejak   timestamptz,
    jeda_sampai  date,
    jeda_alasan  text NOT NULL DEFAULT '',
    jeda_nama    text,
    diubah_nama  text NOT NULL,
    diubah_pada  timestamptz NOT NULL,
    CONSTRAINT otomatis_atur_sah CHECK ((pemilik_id IS NULL) = (pemilik_nama IS NULL) AND (pic_id IS NULL) = (pic_nama IS NULL) AND (jeda_sejak IS NULL) = (jeda_sampai IS NULL) AND (jeda_sejak IS NULL) = (jeda_nama IS NULL) AND (jeda_sejak IS NULL) = (jeda_alasan = ''))
);

CREATE TABLE IF NOT EXISTS perbaikan (
    id             uuid PRIMARY KEY,
    nomor          text NOT NULL,
    menu           text NOT NULL,
    judul          text NOT NULL,
    masalah        text NOT NULL,
    usulan         text NOT NULL DEFAULT '',
    kali           integer NOT NULL,
    per            text NOT NULL,
    menit          numeric(6,1) NOT NULL,
    pengusul_id    text NOT NULL,
    pengusul_nama  text NOT NULL,
    diajukan_pada  timestamptz NOT NULL,
    status         text NOT NULL DEFAULT 'usul',
    gabung_ke      uuid REFERENCES perbaikan(id),
    pic_id         text,
    pic_nama       text,
    batas          date,
    jawaban        text NOT NULL DEFAULT '',
    diputus_nama   text,
    diputus_pada   timestamptz,
    terap_ket      text NOT NULL DEFAULT '',
    diterapkan_pada timestamptz,
    widget         jsonb NOT NULL DEFAULT '{}',
    ukur           jsonb,
    hasil          text,
    hasil_ket      text NOT NULL DEFAULT '',
    hemat_uang     numeric(18,2),
    hemat_dasar    text NOT NULL DEFAULT '',
    dinilai_nama   text,
    dinilai_pada   timestamptz,
    versi          integer NOT NULL DEFAULT 1,
    CONSTRAINT perbaikan_sah CHECK (
        btrim(judul) <> '' AND btrim(masalah) <> '' AND kali > 0 AND menit > 0 AND per IN ('hari', 'minggu', 'bulan')
        AND status IN ('usul', 'jalan', 'terap', 'selesai', 'tolak', 'gabung', 'batal')
        AND (status IN ('usul', 'batal') OR (btrim(jawaban) <> '' AND diputus_pada IS NOT NULL))
        AND (status = 'gabung') = (gabung_ke IS NOT NULL) AND gabung_ke IS DISTINCT FROM id
        AND (status NOT IN ('jalan', 'terap', 'selesai') OR (pic_id IS NOT NULL AND pic_nama IS NOT NULL AND batas IS NOT NULL AND ukur IS NOT NULL))
        AND (status NOT IN ('terap', 'selesai') OR diterapkan_pada IS NOT NULL)
        AND (status = 'selesai') = (hasil IS NOT NULL) AND (hasil IS NULL OR (hasil IN ('terbukti', 'ulang', 'kurang') AND btrim(hasil_ket) <> '' AND dinilai_pada IS NOT NULL))
        AND (hemat_uang IS NULL OR (hemat_uang > 0 AND btrim(hemat_dasar) <> '')))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_perbaikan_nomor ON perbaikan (nomor);
CREATE INDEX IF NOT EXISTS idx_perbaikan_status ON perbaikan (status, diajukan_pada);
CREATE INDEX IF NOT EXISTS idx_perbaikan_pengusul ON perbaikan (pengusul_id);
CREATE INDEX IF NOT EXISTS idx_perbaikan_gabung ON perbaikan (gabung_ke) WHERE gabung_ke IS NOT NULL;

DO $perbaikan$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON otomatis_hari, otomatis_atur, perbaikan TO accapi_app;
    REVOKE DELETE, TRUNCATE ON otomatis_hari, otomatis_atur, perbaikan FROM accapi_app;
  END IF;
END $perbaikan$;
RESET lock_timeout;
