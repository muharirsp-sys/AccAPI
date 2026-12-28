-- 0092: alur kerja (owner Q814-Q823, Q849). EXPAND saja, idempoten. Kembaran: scripts/migrate-pg.mjs, db/schema.ts.
-- alur: satu baris tiap versi; `kode` mengikat versi-versi satu alur. alur_kerja menunjuk versi yang dipakainya, jadi versi baru tidak mengubah pekerjaan yang sedang berjalan.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS alur (
    id            uuid PRIMARY KEY,
    kode          uuid NOT NULL,
    ke            integer NOT NULL,
    nomor         text NOT NULL,
    nama          text NOT NULL,
    tujuan        text NOT NULL,
    langkah       jsonb NOT NULL,
    pemulai       jsonb NOT NULL,
    pemilik_id    text NOT NULL,
    pemilik_nama  text NOT NULL,
    mulai         date NOT NULL,
    sampai        date,
    potong_id     uuid,
    sampai_semula date,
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
    versi         integer NOT NULL DEFAULT 1,
    CONSTRAINT alur_sah CHECK (
        ke > 0 AND btrim(nama) <> '' AND btrim(tujuan) <> '' AND jsonb_typeof(langkah) = 'array' AND jsonb_array_length(langkah) > 0 AND jsonb_typeof(pemulai) = 'object' AND (sampai IS NULL OR sampai >= mulai)
        AND status IN ('draf', 'ajukan', 'sah', 'henti', 'batal') AND (status NOT IN ('ajukan', 'sah') OR (coba IS NOT NULL AND diajukan_pada IS NOT NULL))
        AND (status <> 'sah' OR (diputus_pada IS NOT NULL AND diputus_id <> oleh_id)) AND (status = 'henti') = (henti_pada IS NOT NULL) AND (status = 'henti') = (btrim(henti_ket) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_alur_versi ON alur (kode, ke);
CREATE UNIQUE INDEX IF NOT EXISTS uq_alur_nomor ON alur (nomor, ke);
CREATE UNIQUE INDEX IF NOT EXISTS uq_alur_rancangan ON alur (kode) WHERE status IN ('draf', 'ajukan');
CREATE INDEX IF NOT EXISTS idx_alur_status ON alur (status, mulai);

CREATE TABLE IF NOT EXISTS alur_bersama (
    id        uuid PRIMARY KEY,
    nama      text NOT NULL,
    tugas     text NOT NULL,
    petugas   jsonb NOT NULL,
    jam       integer NOT NULL,
    hasil     jsonb NOT NULL,
    aktif     boolean NOT NULL DEFAULT true,
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    versi     integer NOT NULL DEFAULT 1,
    CONSTRAINT alur_bersama_sah CHECK (btrim(nama) <> '' AND btrim(tugas) <> '' AND jam > 0 AND jsonb_typeof(petugas) = 'object' AND jsonb_typeof(hasil) = 'array' AND jsonb_array_length(hasil) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_alur_bersama_nama ON alur_bersama (upper(nama)) WHERE aktif;

CREATE TABLE IF NOT EXISTS alur_kerja (
    id           uuid PRIMARY KEY,
    nomor        text NOT NULL,
    alur_id      uuid NOT NULL REFERENCES alur(id),
    kode         uuid NOT NULL,
    judul        text NOT NULL,
    uraian       text NOT NULL DEFAULT '',
    rujukan      text NOT NULL DEFAULT '',
    pemulai_id   text NOT NULL,
    pemulai_nama text NOT NULL,
    status       text NOT NULL DEFAULT 'jalan',
    dibuat_pada  timestamptz NOT NULL,
    selesai_pada timestamptz,
    henti_nama   text,
    henti_ket    text NOT NULL DEFAULT '',
    versi        integer NOT NULL DEFAULT 1,
    CONSTRAINT alur_kerja_sah CHECK (
        btrim(judul) <> '' AND status IN ('jalan', 'selesai', 'henti') AND (status = 'jalan') = (selesai_pada IS NULL) AND (status = 'henti') = (henti_nama IS NOT NULL) AND (status = 'henti') = (btrim(henti_ket) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_alur_kerja_nomor ON alur_kerja (nomor);
CREATE INDEX IF NOT EXISTS idx_alur_kerja_kode ON alur_kerja (kode, status, dibuat_pada);
CREATE INDEX IF NOT EXISTS idx_alur_kerja_pemulai ON alur_kerja (pemulai_id, dibuat_pada);

CREATE TABLE IF NOT EXISTS alur_tugas (
    kerja_id      uuid NOT NULL REFERENCES alur_kerja(id),
    urut          integer NOT NULL,
    langkah       text NOT NULL,
    nama          text NOT NULL,
    putaran       integer NOT NULL,
    status        text NOT NULL,
    dari          jsonb NOT NULL DEFAULT '[]',
    penerima      text NOT NULL,
    penerima_nama text NOT NULL,
    dibuka_pada   timestamptz,
    batas         timestamptz,
    hasil         text,
    catatan       text NOT NULL DEFAULT '',
    oleh_id       text,
    oleh_nama     text,
    selesai_pada  timestamptz,
    PRIMARY KEY (kerja_id, urut),
    CONSTRAINT alur_tugas_sah CHECK (
        urut > 0 AND putaran > 0 AND btrim(nama) <> '' AND btrim(penerima) <> '' AND status IN ('tunggu', 'buka', 'selesai', 'lewat') AND (status NOT IN ('buka', 'selesai') OR (dibuka_pada IS NOT NULL AND batas IS NOT NULL))
        AND (status = 'selesai') = (hasil IS NOT NULL) AND (status = 'selesai') = (oleh_id IS NOT NULL) AND (status = 'selesai') = (selesai_pada IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_alur_tugas_buka ON alur_tugas (penerima) WHERE status = 'buka';
CREATE INDEX IF NOT EXISTS idx_alur_tugas_oleh ON alur_tugas (oleh_id) WHERE oleh_id IS NOT NULL;

DO $alur$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON alur, alur_bersama, alur_kerja, alur_tugas TO accapi_app;
    REVOKE DELETE, TRUNCATE ON alur, alur_bersama, alur_kerja, alur_tugas FROM accapi_app;
  END IF;
END $alur$;
RESET lock_timeout;
