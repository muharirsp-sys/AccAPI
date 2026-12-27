-- 0089 pusat persetujuan, pengganti persetujuan, dan rapat (owner Q743-Q773, Q794-Q803, Q1136). EXPAND saja, bisa diulang.
--   Pengajuannya tetap disimpan dan diputuskan di tabel tiap bagian; di sini hanya bukti siapa memutuskan apa, berdasarkan isi yang dilihatnya.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS persetujuan_wakil (
    id         uuid PRIMARY KEY,
    dari_id    text NOT NULL,
    dari_nama  text NOT NULL,
    ke_id      text NOT NULL,
    ke_nama    text NOT NULL,
    jenis      jsonb NOT NULL,
    batas      numeric(18, 2),
    mulai      date NOT NULL,
    sampai     date NOT NULL,
    alasan     text NOT NULL,
    pada       timestamptz NOT NULL,
    cabut_nama text,
    cabut_pada timestamptz,
    CONSTRAINT persetujuan_wakil_sah CHECK (dari_id <> ke_id AND jsonb_typeof(jenis) = 'array' AND jsonb_array_length(jenis) > 0 AND (batas IS NULL OR batas > 0) AND sampai >= mulai AND sampai - mulai <= 29 AND btrim(alasan) <> '' AND (cabut_nama IS NULL) = (cabut_pada IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_persetujuan_wakil_ke ON persetujuan_wakil (ke_id, sampai);
CREATE INDEX IF NOT EXISTS idx_persetujuan_wakil_dari ON persetujuan_wakil (dari_id, sampai);

CREATE TABLE IF NOT EXISTS persetujuan_putus (
    id              uuid PRIMARY KEY,
    jenis           text NOT NULL,
    objek_id        text NOT NULL,
    judul           text NOT NULL,
    nilai           numeric(18, 2),
    isi             jsonb NOT NULL,
    sidik           text NOT NULL,
    putusan         text NOT NULL,
    alasan          text NOT NULL DEFAULT '',
    izin            text NOT NULL,
    jabatan         text NOT NULL DEFAULT '',
    oleh_id         text NOT NULL,
    oleh_nama       text NOT NULL,
    wakil_id        uuid REFERENCES persetujuan_wakil(id),
    wakil_dari_id   text,
    wakil_dari_nama text,
    pada            timestamptz NOT NULL,
    hasil           text NOT NULL DEFAULT 'mulai',
    pesan           text NOT NULL DEFAULT '',
    CONSTRAINT persetujuan_putus_sah CHECK (putusan IN ('setuju', 'tolak') AND (putusan = 'setuju' OR btrim(alasan) <> '') AND hasil IN ('mulai', 'selesai', 'gagal') AND sidik ~ '^[0-9a-f]{64}$' AND (wakil_id IS NULL) = (wakil_dari_id IS NULL) AND (wakil_dari_id IS NULL OR wakil_dari_id <> oleh_id))
);
CREATE INDEX IF NOT EXISTS idx_persetujuan_putus_oleh ON persetujuan_putus (oleh_id, pada);
CREATE INDEX IF NOT EXISTS idx_persetujuan_putus_objek ON persetujuan_putus (jenis, objek_id);

CREATE TABLE IF NOT EXISTS persetujuan_tanya (
    id           uuid PRIMARY KEY,
    jenis        text NOT NULL,
    objek_id     text NOT NULL,
    judul        text NOT NULL,
    isi          text NOT NULL,
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    kepada_id    text NOT NULL,
    kepada_nama  text NOT NULL,
    jawab        text NOT NULL DEFAULT '',
    jawab_pada   timestamptz,
    CONSTRAINT persetujuan_tanya_sah CHECK (btrim(isi) <> '' AND oleh_id <> kepada_id AND (btrim(jawab) = '') = (jawab_pada IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_persetujuan_tanya_objek ON persetujuan_tanya (jenis, objek_id);
CREATE INDEX IF NOT EXISTS idx_persetujuan_tanya_kepada ON persetujuan_tanya (kepada_id, jawab_pada);

CREATE TABLE IF NOT EXISTS rapat (
    id           uuid PRIMARY KEY,
    nomor        text NOT NULL,
    jenis        text NOT NULL,
    judul        text NOT NULL,
    principal    text NOT NULL DEFAULT '',
    mulai        timestamptz NOT NULL,
    menit        integer NOT NULL,
    tempat       text NOT NULL DEFAULT '',
    pesan_id     uuid REFERENCES umum_pesan(id),
    ketua_id     text NOT NULL,
    ketua_nama   text NOT NULL,
    notulis_id   text NOT NULL,
    notulis_nama text NOT NULL,
    peserta      jsonb NOT NULL DEFAULT '[]',
    tamu         text NOT NULL DEFAULT '',
    agenda       jsonb NOT NULL DEFAULT '[]',
    notulen      jsonb NOT NULL DEFAULT '{}',
    status       text NOT NULL DEFAULT 'jadwal',
    status_ket   text NOT NULL DEFAULT '',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    diubah_nama  text NOT NULL,
    diubah_pada  timestamptz NOT NULL,
    terbit_nama  text,
    terbit_pada  timestamptz,
    CONSTRAINT rapat_sah CHECK (nomor ~ '^RP-[0-9]{4}-[0-9]{3,}$' AND jenis IN ('harian', 'mingguan', 'bulanan', 'principal', 'sales', 'direksi', 'masalah') AND btrim(judul) <> '' AND menit BETWEEN 5 AND 720 AND jsonb_typeof(peserta) = 'array' AND jsonb_typeof(agenda) = 'array' AND jsonb_typeof(notulen) = 'object' AND status IN ('jadwal', 'terbit', 'batal') AND (status = 'terbit') = (terbit_pada IS NOT NULL) AND (status <> 'batal' OR btrim(status_ket) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_rapat_nomor ON rapat (nomor);
CREATE INDEX IF NOT EXISTS idx_rapat_mulai ON rapat (mulai);

CREATE TABLE IF NOT EXISTS rapat_keputusan (
    id           uuid PRIMARY KEY,
    rapat_id     uuid NOT NULL REFERENCES rapat(id),
    urut         integer NOT NULL,
    isi          text NOT NULL,
    pic_id       text NOT NULL,
    pic_nama     text NOT NULL,
    batas        date NOT NULL,
    ukuran       text NOT NULL DEFAULT '',
    dukungan     text NOT NULL DEFAULT '',
    evaluasi     date,
    status       text NOT NULL DEFAULT 'jalan',
    hasil        text NOT NULL DEFAULT '',
    lapor_pada   timestamptz,
    periksa_id   text,
    periksa_nama text,
    periksa_pada timestamptz,
    periksa_ket  text NOT NULL DEFAULT '',
    dampak       text NOT NULL DEFAULT '',
    dampak_nama  text,
    dampak_pada  timestamptz,
    CONSTRAINT rapat_keputusan_sah CHECK (btrim(isi) <> '' AND status IN ('jalan', 'lapor', 'selesai', 'batal') AND (status <> 'lapor' OR btrim(hasil) <> '') AND (status NOT IN ('selesai', 'batal') OR periksa_pada IS NOT NULL) AND (status <> 'batal' OR btrim(periksa_ket) <> '') AND (dampak = '') = (dampak_pada IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_rapat_keputusan ON rapat_keputusan (rapat_id, urut);
CREATE INDEX IF NOT EXISTS idx_rapat_keputusan_pic ON rapat_keputusan (pic_id, status);

DO $persetujuan$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT ON persetujuan_wakil, persetujuan_putus, persetujuan_tanya, rapat, rapat_keputusan TO accapi_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON persetujuan_wakil, persetujuan_putus, persetujuan_tanya, rapat, rapat_keputusan FROM accapi_app;
    GRANT UPDATE (cabut_nama, cabut_pada) ON persetujuan_wakil TO accapi_app;
    GRANT UPDATE (hasil, pesan) ON persetujuan_putus TO accapi_app;
    GRANT UPDATE (jawab, jawab_pada) ON persetujuan_tanya TO accapi_app;
    GRANT UPDATE ON rapat, rapat_keputusan TO accapi_app;
  END IF;
END $persetujuan$;
RESET lock_timeout;
