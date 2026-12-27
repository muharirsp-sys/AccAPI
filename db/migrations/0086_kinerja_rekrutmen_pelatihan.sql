-- 0086: Kinerja, rekrutmen, dan pelatihan (owner Q385-Q394, Q406-Q413, Q415-Q431, Q435, Q436, Q440, Q441). Di skema `hr` bersama data karyawan, jadi tidak terbaca akun baca-saja di server.
-- EXPAND dan idempoten: tabel baru, ditambah tiga kolom keterangan SOP di super_ai_panduan. Tidak ada ukuran, bobot, atau target bawaan. Kembaran: scripts/migrate-pg.mjs, db/schema.ts.

SET lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS hr;

-- Ukuran, bobot, dan target satu jabatan. Berlaku sejak bulan mulai; perubahan membuat susunan baru.
CREATE TABLE IF NOT EXISTS hr.kinerja_susunan (
    id           uuid PRIMARY KEY,
    urut         bigserial NOT NULL,
    jabatan_id   uuid NOT NULL REFERENCES hr.jabatan (id),
    mulai        date NOT NULL,
    butir        jsonb NOT NULL,
    alasan       text NOT NULL,
    status       text NOT NULL DEFAULT 'usul',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    putus_id     text,
    putus_nama   text,
    putus_pada   timestamptz,
    putus_alasan text NOT NULL DEFAULT '',
    CONSTRAINT kinerja_susunan_isi CHECK (extract(day FROM mulai) = 1 AND jsonb_typeof(butir) = 'array' AND status IN ('usul', 'sah', 'tolak', 'batal') AND (status = 'usul') = (putus_pada IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_kinerja_susunan_usul ON hr.kinerja_susunan (jabatan_id) WHERE status = 'usul';
CREATE INDEX IF NOT EXISTS idx_hr_kinerja_susunan ON hr.kinerja_susunan (jabatan_id, mulai);

-- Penilaian satu orang untuk satu masa. Sejak dikirim, angkanya hanya berubah lewat jawaban keberatan.
CREATE TABLE IF NOT EXISTS hr.kinerja_nilai (
    id              uuid PRIMARY KEY,
    karyawan_id     uuid NOT NULL REFERENCES hr.karyawan (id),
    jenis           text NOT NULL,
    masa            text NOT NULL,
    jabatan_id      uuid REFERENCES hr.jabatan (id),
    jabatan         text NOT NULL DEFAULT '',
    susunan_id      uuid REFERENCES hr.kinerja_susunan (id),
    penilai_id      uuid REFERENCES hr.karyawan (id),
    butir           jsonb NOT NULL,
    bulanan         jsonb NOT NULL DEFAULT '[]',
    nilai           numeric(6, 1),
    terhitung       smallint NOT NULL DEFAULT 0,
    hasil           text NOT NULL DEFAULT '',
    hambatan        text NOT NULL DEFAULT '',
    dukungan        text NOT NULL DEFAULT '',
    status          text NOT NULL DEFAULT 'draf',
    tanggapan       text NOT NULL DEFAULT '',
    ditanggapi_pada timestamptz,
    alasan          text NOT NULL DEFAULT '',
    oleh_id         text NOT NULL,
    oleh_nama       text NOT NULL,
    pada            timestamptz NOT NULL,
    dikirim_nama    text,
    dikirim_pada    timestamptz,
    selesai_nama    text,
    selesai_pada    timestamptz,
    diubah_pada     timestamptz NOT NULL,
    CONSTRAINT kinerja_nilai_isi CHECK (jenis IN ('bulan', 'kuartal', 'tahun') AND masa ~ '^[0-9]{4}(-(0[1-9]|1[0-2]|K[1-4]))?$' AND jsonb_typeof(butir) = 'array' AND jsonb_typeof(bulanan) = 'array' AND terhitung BETWEEN 0 AND 100
        AND status IN ('draf', 'dikirim', 'selesai', 'batal') AND (status <> 'dikirim' OR dikirim_pada IS NOT NULL) AND (status = 'selesai') = (selesai_pada IS NOT NULL) AND (status <> 'batal' OR btrim(alasan) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_kinerja_nilai ON hr.kinerja_nilai (karyawan_id, masa) WHERE status <> 'batal';
CREATE INDEX IF NOT EXISTS idx_hr_kinerja_nilai ON hr.kinerja_nilai (masa, status);

-- Keberatan karyawan atas satu ukuran, beserta jawabannya.
CREATE TABLE IF NOT EXISTS hr.kinerja_keberatan (
    id         uuid PRIMARY KEY,
    nilai_id   uuid NOT NULL REFERENCES hr.kinerja_nilai (id),
    butir      text NOT NULL,
    nama       text NOT NULL,
    isi        text NOT NULL,
    pada       timestamptz NOT NULL,
    jawab      text,
    lama       numeric(18, 2),
    baru       numeric(18, 2),
    jawab_id   text,
    jawab_nama text,
    jawab_pada timestamptz,
    CONSTRAINT kinerja_keberatan_isi CHECK (btrim(butir) <> '' AND btrim(isi) <> '' AND (jawab IS NULL) = (jawab_pada IS NULL) AND (jawab IS NULL OR btrim(jawab) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_kinerja_keberatan ON hr.kinerja_keberatan (nilai_id, butir) WHERE jawab IS NULL;
CREATE INDEX IF NOT EXISTS idx_hr_kinerja_keberatan ON hr.kinerja_keberatan (nilai_id);

-- Tanggung jawab, syarat, soal tes, dan pertanyaan wawancara satu jabatan.
CREATE TABLE IF NOT EXISTS hr.uraian_jabatan (
    id           uuid PRIMARY KEY,
    urut         bigserial NOT NULL,
    jabatan_id   uuid NOT NULL REFERENCES hr.jabatan (id),
    isi          jsonb NOT NULL,
    alasan       text NOT NULL,
    status       text NOT NULL DEFAULT 'usul',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    putus_id     text,
    putus_nama   text,
    putus_pada   timestamptz,
    putus_alasan text NOT NULL DEFAULT '',
    CONSTRAINT uraian_jabatan_isi CHECK (jsonb_typeof(isi) = 'object' AND status IN ('usul', 'sah', 'tolak', 'batal') AND (status = 'usul') = (putus_pada IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_uraian_jabatan_usul ON hr.uraian_jabatan (jabatan_id) WHERE status = 'usul';
CREATE INDEX IF NOT EXISTS idx_hr_uraian_jabatan ON hr.uraian_jabatan (jabatan_id, urut);

-- Permintaan karyawan dari kepala bagian.
CREATE TABLE IF NOT EXISTS hr.butuh (
    id           uuid PRIMARY KEY,
    nomor        text NOT NULL UNIQUE,
    jabatan_id   uuid NOT NULL REFERENCES hr.jabatan (id),
    jumlah       smallint NOT NULL,
    alasan       text NOT NULL,
    kemampuan    text NOT NULL,
    sebelum      date NOT NULL,
    mendesak     boolean NOT NULL DEFAULT false,
    anggaran     numeric(18, 0),
    uraian_id    uuid REFERENCES hr.uraian_jabatan (id),
    status       text NOT NULL DEFAULT 'diajukan',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    putus_id     text,
    putus_nama   text,
    putus_pada   timestamptz,
    putus_alasan text NOT NULL DEFAULT '',
    ditutup_pada timestamptz,
    CONSTRAINT butuh_isi CHECK (jumlah BETWEEN 1 AND 100 AND btrim(alasan) <> '' AND btrim(kemampuan) <> '' AND (anggaran IS NULL OR anggaran >= 0) AND status IN ('diajukan', 'disetujui', 'ditolak', 'terpenuhi', 'batal')
        AND (status NOT IN ('disetujui', 'ditolak', 'terpenuhi') OR putus_pada IS NOT NULL) AND (status IN ('ditolak', 'terpenuhi', 'batal')) = (ditutup_pada IS NOT NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(putus_alasan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_hr_butuh ON hr.butuh (status, sebelum);

CREATE TABLE IF NOT EXISTS hr.kandidat (
    id          uuid PRIMARY KEY,
    butuh_id    uuid NOT NULL REFERENCES hr.butuh (id),
    nama        text NOT NULL,
    no_hp       text NOT NULL DEFAULT '',
    email       text NOT NULL DEFAULT '',
    asal        text NOT NULL,
    melamar     date NOT NULL,
    biaya       numeric(18, 0) NOT NULL DEFAULT 0,
    berkas_id   uuid REFERENCES hr.berkas_isi (id),
    tahap       text NOT NULL DEFAULT 'lamaran',
    status      text NOT NULL DEFAULT 'berjalan',
    alasan      text NOT NULL DEFAULT '',
    karyawan_id uuid REFERENCES hr.karyawan (id),
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    diubah_pada timestamptz NOT NULL,
    CONSTRAINT kandidat_isi CHECK (btrim(nama) <> '' AND btrim(asal) <> '' AND biaya >= 0 AND tahap IN ('lamaran', 'administrasi', 'tes', 'wawancara_hrd', 'wawancara_user', 'persetujuan', 'penawaran', 'diterima')
        AND status IN ('berjalan', 'diterima', 'berhenti', 'mundur') AND (status = 'diterima') = (karyawan_id IS NOT NULL) AND (status = 'diterima') = (tahap = 'diterima') AND (status NOT IN ('berhenti', 'mundur') OR btrim(alasan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_hr_kandidat ON hr.kandidat (butuh_id, status);

-- Hasil tiap tahap; tidak pernah diubah, yang keliru ditambah catatan baru.
CREATE TABLE IF NOT EXISTS hr.kandidat_tahap (
    id          uuid PRIMARY KEY,
    kandidat_id uuid NOT NULL REFERENCES hr.kandidat (id),
    tahap       text NOT NULL,
    putusan     text NOT NULL,
    nilai       jsonb NOT NULL DEFAULT '[]',
    catatan     text NOT NULL DEFAULT '',
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    CONSTRAINT kandidat_tahap_isi CHECK (putusan IN ('lanjut', 'berhenti', 'mundur', 'catatan') AND jsonb_typeof(nilai) = 'array')
);
CREATE INDEX IF NOT EXISTS idx_hr_kandidat_tahap ON hr.kandidat_tahap (kandidat_id, pada);

-- Materi pelatihan, bisa ditautkan ke SOP (super_ai_panduan). soal memuat kunci jawabannya, jadi tidak pernah dikirim utuh ke yang belajar.
CREATE TABLE IF NOT EXISTS hr.materi (
    id           uuid PRIMARY KEY,
    kode         text NOT NULL,
    versi        integer NOT NULL,
    judul        text NOT NULL,
    isi          text NOT NULL DEFAULT '',
    tautan       text NOT NULL DEFAULT '',
    berkas_id    uuid REFERENCES hr.berkas_isi (id),
    sop_kode     text NOT NULL DEFAULT '',
    sop_versi    integer,
    jabatan      jsonb NOT NULL DEFAULT '[]',
    wajib        boolean NOT NULL DEFAULT false,
    akses        jsonb NOT NULL DEFAULT '[]',
    soal         jsonb NOT NULL DEFAULT '[]',
    lulus        smallint NOT NULL DEFAULT 80,
    ulang_bulan  smallint,
    perubahan    text NOT NULL DEFAULT '',
    ulangi       boolean NOT NULL DEFAULT true,
    batas_hari   smallint NOT NULL DEFAULT 14,
    status       text NOT NULL DEFAULT 'draf',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    putus_id     text,
    putus_nama   text,
    putus_pada   timestamptz,
    putus_alasan text NOT NULL DEFAULT '',
    UNIQUE (kode, versi),
    CONSTRAINT materi_isi CHECK (kode ~ '^[A-Z0-9-]{2,30}$' AND versi >= 1 AND btrim(judul) <> '' AND (btrim(isi) <> '' OR btrim(tautan) <> '' OR berkas_id IS NOT NULL OR sop_kode <> '') AND (sop_kode = '') = (sop_versi IS NULL) AND jsonb_typeof(jabatan) = 'array' AND jsonb_typeof(akses) = 'array' AND jsonb_typeof(soal) = 'array'
        AND lulus BETWEEN 1 AND 100 AND (ulang_bulan IS NULL OR ulang_bulan BETWEEN 1 AND 60) AND batas_hari BETWEEN 1 AND 365 AND status IN ('draf', 'terbit', 'diganti', 'dicabut') AND (status = 'draf') = (putus_pada IS NULL) AND (status <> 'dicabut' OR btrim(putus_alasan) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_materi_draf ON hr.materi (kode) WHERE status = 'draf';
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_materi_terbit ON hr.materi (kode) WHERE status = 'terbit';

CREATE TABLE IF NOT EXISTS hr.belajar (
    id          uuid PRIMARY KEY,
    materi_id   uuid NOT NULL REFERENCES hr.materi (id),
    karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
    jawaban     jsonb NOT NULL DEFAULT '[]',
    nilai       smallint NOT NULL,
    lulus       boolean NOT NULL,
    pada        timestamptz NOT NULL,
    CONSTRAINT belajar_isi CHECK (nilai BETWEEN 0 AND 100 AND jsonb_typeof(jawaban) = 'array')
);
CREATE INDEX IF NOT EXISTS idx_hr_belajar ON hr.belajar (karyawan_id, materi_id, pada);

CREATE TABLE IF NOT EXISTS hr.kemampuan (
    id        uuid PRIMARY KEY,
    nama      text NOT NULL,
    bagian_id uuid NOT NULL REFERENCES hr.bagian (id),
    penting   boolean NOT NULL DEFAULT false,
    perlu     jsonb NOT NULL DEFAULT '{}',
    aktif     boolean NOT NULL DEFAULT true,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT kemampuan_isi CHECK (btrim(nama) <> '' AND jsonb_typeof(perlu) = 'object')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_kemampuan_nama ON hr.kemampuan (bagian_id, upper(nama)) WHERE aktif;

-- Yang terakhir yang berlaku; perubahan menambah baris.
CREATE TABLE IF NOT EXISTS hr.kemampuan_orang (
    id           uuid PRIMARY KEY,
    urut         bigserial NOT NULL,
    kemampuan_id uuid NOT NULL REFERENCES hr.kemampuan (id),
    karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
    tingkat      smallint NOT NULL,
    mentor       boolean NOT NULL DEFAULT false,
    bukti        text NOT NULL,
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    CONSTRAINT kemampuan_orang_isi CHECK (tingkat BETWEEN 0 AND 4 AND btrim(bukti) <> '' AND (NOT mentor OR tingkat >= 3))
);
CREATE INDEX IF NOT EXISTS idx_hr_kemampuan_orang ON hr.kemampuan_orang (karyawan_id, kemampuan_id, urut);

CREATE TABLE IF NOT EXISTS hr.rencana (
    id           uuid PRIMARY KEY,
    karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
    kemampuan_id uuid NOT NULL REFERENCES hr.kemampuan (id),
    tingkat      smallint NOT NULL,
    langkah      text NOT NULL,
    materi_kode  text NOT NULL DEFAULT '',
    mentor_id    uuid REFERENCES hr.karyawan (id),
    batas        date NOT NULL,
    status       text NOT NULL DEFAULT 'berjalan',
    hasil        text NOT NULL DEFAULT '',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    ditutup_nama text,
    ditutup_pada timestamptz,
    CONSTRAINT rencana_isi CHECK (tingkat BETWEEN 1 AND 4 AND btrim(langkah) <> '' AND mentor_id IS DISTINCT FROM karyawan_id AND status IN ('berjalan', 'selesai', 'batal') AND (status = 'berjalan') = (ditutup_pada IS NULL) AND (status = 'berjalan' OR btrim(hasil) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_rencana ON hr.rencana (karyawan_id, kemampuan_id) WHERE status = 'berjalan';

-- SOP (Q423): pemilik proses, pengecualian, dan dokumen pendukung.
ALTER TABLE super_ai_panduan ADD COLUMN IF NOT EXISTS pemilik text NOT NULL DEFAULT '';
ALTER TABLE super_ai_panduan ADD COLUMN IF NOT EXISTS pengecualian text NOT NULL DEFAULT '';
ALTER TABLE super_ai_panduan ADD COLUMN IF NOT EXISTS dokumen text NOT NULL DEFAULT '';

DO $kinerja$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT USAGE ON SCHEMA hr TO accapi_app;
    GRANT SELECT, INSERT ON hr.kinerja_susunan, hr.kinerja_nilai, hr.kinerja_keberatan, hr.uraian_jabatan, hr.butuh, hr.kandidat, hr.kandidat_tahap, hr.materi, hr.belajar, hr.kemampuan, hr.kemampuan_orang, hr.rencana TO accapi_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA hr TO accapi_app;
    GRANT UPDATE ON hr.kinerja_susunan, hr.kinerja_nilai, hr.kinerja_keberatan, hr.uraian_jabatan, hr.butuh, hr.kandidat, hr.materi, hr.kemampuan, hr.rencana TO accapi_app;
    REVOKE DELETE, TRUNCATE ON hr.kinerja_susunan, hr.kinerja_nilai, hr.kinerja_keberatan, hr.uraian_jabatan, hr.butuh, hr.kandidat, hr.kandidat_tahap, hr.materi, hr.belajar, hr.kemampuan, hr.kemampuan_orang, hr.rencana FROM accapi_app;
    REVOKE UPDATE ON hr.kandidat_tahap, hr.belajar, hr.kemampuan_orang FROM accapi_app;
    -- Hanya pemiliknya yang bisa dipindah, saat data karyawan dobel digabungkan.
    GRANT UPDATE (karyawan_id) ON hr.belajar TO accapi_app;
  END IF;
END $kinerja$;
RESET lock_timeout;
