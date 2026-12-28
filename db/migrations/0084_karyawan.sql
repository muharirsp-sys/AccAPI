-- 0084: Karyawan dan kehadiran (owner Q343-Q371, Q414, Q432-Q434, Q438). EXPAND saja, bisa diulang.
--   Skema sendiri (`hr`), bukan `public`: akun baca-saja di server mendapat hak baca atas semua tabel `public`, sedangkan data karyawan dan pengaduan tidak boleh ikut terbaca di sana.
--   Berkas karyawan disimpan di sini (berkas_isi) supaya ikut cadangan basis data. Tidak ada baris yang dihapus aplikasi.
SET lock_timeout = '5s';
CREATE SCHEMA IF NOT EXISTS hr;
CREATE TABLE IF NOT EXISTS hr.bagian (
    id        uuid PRIMARY KEY,
    nama      text NOT NULL,
    induk_id  uuid REFERENCES hr.bagian (id),
    aktif     boolean NOT NULL DEFAULT true,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT bagian_isi CHECK (btrim(nama) <> '' AND induk_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_bagian_nama ON hr.bagian (upper(nama)) WHERE aktif;
CREATE TABLE IF NOT EXISTS hr.jabatan (
    id            uuid PRIMARY KEY,
    nama          text NOT NULL,
    bagian_id     uuid NOT NULL REFERENCES hr.bagian (id),
    tingkat       smallint NOT NULL,
    posisi        integer NOT NULL DEFAULT 0,
    minimal_hadir integer NOT NULL DEFAULT 0,
    aktif         boolean NOT NULL DEFAULT true,
    oleh_nama     text NOT NULL,
    pada          timestamptz NOT NULL,
    CONSTRAINT jabatan_isi CHECK (btrim(nama) <> '' AND tingkat BETWEEN 1 AND 9 AND posisi BETWEEN 0 AND 1000 AND minimal_hadir BETWEEN 0 AND 1000)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_jabatan_nama ON hr.jabatan (bagian_id, upper(nama)) WHERE aktif;
CREATE TABLE IF NOT EXISTS hr.karyawan (
    id           uuid PRIMARY KEY,
    nomor        text NOT NULL UNIQUE,
    nama         text NOT NULL,
    no_hp        text NOT NULL DEFAULT '',
    user_id      text UNIQUE,
    nomor_mesin  text UNIQUE,
    pribadi      jsonb NOT NULL DEFAULT '{}',
    digabung_ke  uuid REFERENCES hr.karyawan (id),
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    diubah_pada  timestamptz NOT NULL,
    CONSTRAINT karyawan_isi CHECK (nomor ~ '^[0-9]{6}$' AND btrim(nama) <> '' AND digabung_ke IS DISTINCT FROM id)
);
CREATE TABLE IF NOT EXISTS hr.kode (
    kode        text PRIMARY KEY,
    karyawan_id uuid REFERENCES hr.karyawan (id),
    alasan      text NOT NULL DEFAULT '',
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    CONSTRAINT kode_isi CHECK (btrim(kode) <> '' AND (karyawan_id IS NOT NULL OR btrim(alasan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_hr_kode_karyawan ON hr.kode (karyawan_id);
CREATE TABLE IF NOT EXISTS hr.masa_kerja (
    id            uuid PRIMARY KEY,
    karyawan_id   uuid NOT NULL REFERENCES hr.karyawan (id),
    ikatan        text NOT NULL,
    awal          date NOT NULL,
    mulai         date NOT NULL,
    selesai       date,
    ikatan_sampai date,
    sebab         text NOT NULL DEFAULT '',
    batal_alasan  text NOT NULL DEFAULT '',
    oleh_nama     text NOT NULL,
    pada          timestamptz NOT NULL,
    CONSTRAINT masa_kerja_isi CHECK (ikatan IN ('tetap', 'kontrak', 'percobaan', 'harian') AND awal <= mulai AND (selesai IS NULL OR selesai >= mulai) AND (ikatan_sampai IS NULL OR ikatan_sampai >= mulai))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_masa_kerja_terbuka ON hr.masa_kerja (karyawan_id) WHERE selesai IS NULL AND batal_alasan = '';
CREATE INDEX IF NOT EXISTS idx_hr_masa_kerja ON hr.masa_kerja (karyawan_id, mulai);
CREATE TABLE IF NOT EXISTS hr.tugas (
    id          uuid PRIMARY KEY,
    karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
    jenis       text NOT NULL,
    jabatan_id  uuid NOT NULL REFERENCES hr.jabatan (id),
    divisi      jsonb NOT NULL DEFAULT '[]',
    area        text NOT NULL DEFAULT '',
    atasan_id   uuid REFERENCES hr.karyawan (id),
    pengarah    jsonb NOT NULL DEFAULT '[]',
    mulai       date NOT NULL,
    selesai     date,
    alasan      text NOT NULL,
    batal_alasan text NOT NULL DEFAULT '',
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    CONSTRAINT tugas_isi CHECK (jenis IN ('utama', 'tambahan', 'sementara') AND atasan_id IS DISTINCT FROM karyawan_id AND (selesai IS NULL OR selesai >= mulai) AND (jenis <> 'sementara' OR selesai IS NOT NULL) AND btrim(alasan) <> '')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_tugas_utama ON hr.tugas (karyawan_id) WHERE jenis = 'utama' AND selesai IS NULL AND batal_alasan = '';
CREATE INDEX IF NOT EXISTS idx_hr_tugas ON hr.tugas (karyawan_id, mulai);
CREATE INDEX IF NOT EXISTS idx_hr_tugas_atasan ON hr.tugas (atasan_id) WHERE atasan_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS hr.berkas_isi (
    id        uuid PRIMARY KEY,
    nama      text NOT NULL,
    tipe      text NOT NULL,
    ukuran    integer NOT NULL,
    isi       bytea NOT NULL,
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT berkas_isi_tipe CHECK (tipe IN ('application/pdf', 'image/jpeg', 'image/png') AND ukuran BETWEEN 1 AND 8388608 AND octet_length(isi) = ukuran)
);
CREATE TABLE IF NOT EXISTS hr.berkas (
    id             uuid PRIMARY KEY,
    karyawan_id    uuid NOT NULL REFERENCES hr.karyawan (id),
    jenis          text NOT NULL,
    judul          text NOT NULL,
    nomor          text NOT NULL DEFAULT '',
    berlaku_sampai date,
    isi_id         uuid REFERENCES hr.berkas_isi (id),
    status         text NOT NULL DEFAULT 'aktif',
    alasan         text NOT NULL DEFAULT '',
    oleh_nama      text NOT NULL,
    pada           timestamptz NOT NULL,
    CONSTRAINT berkas_isi_sah CHECK (jenis IN ('kontrak', 'identitas', 'sertifikat', 'sim', 'ijazah', 'kesehatan', 'lain') AND btrim(judul) <> '' AND status IN ('aktif', 'diganti', 'batal') AND (status = 'aktif' OR btrim(alasan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_hr_berkas ON hr.berkas (karyawan_id, status);
CREATE TABLE IF NOT EXISTS hr.rangkaian (
    id          uuid PRIMARY KEY,
    karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
    jenis       text NOT NULL,
    tanggal     date NOT NULL,
    keterangan  text NOT NULL DEFAULT '',
    status      text NOT NULL DEFAULT 'berjalan',
    alasan      text NOT NULL DEFAULT '',
    dibuat_nama text NOT NULL,
    dibuat_pada timestamptz NOT NULL,
    ditutup_pada timestamptz,
    CONSTRAINT rangkaian_isi CHECK (jenis IN ('masuk', 'mutasi', 'keluar') AND status IN ('berjalan', 'selesai', 'batal') AND (status = 'berjalan') = (ditutup_pada IS NULL) AND (status <> 'batal' OR btrim(alasan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_hr_rangkaian ON hr.rangkaian (status, tanggal);
CREATE TABLE IF NOT EXISTS hr.rangkaian_butir (
    id           uuid PRIMARY KEY,
    rangkaian_id uuid NOT NULL REFERENCES hr.rangkaian (id),
    urut         integer NOT NULL,
    bagian       text NOT NULL,
    isi          text NOT NULL,
    pj_id        text,
    pj_nama      text NOT NULL DEFAULT '',
    hasil        text,
    catatan      text NOT NULL DEFAULT '',
    oleh_nama    text,
    pada         timestamptz,
    UNIQUE (rangkaian_id, urut),
    CONSTRAINT rangkaian_butir_isi CHECK (btrim(bagian) <> '' AND btrim(isi) <> '' AND (hasil IS NULL OR hasil IN ('selesai', 'tidak_perlu')) AND (hasil IS NULL) = (pada IS NULL) AND (hasil IS DISTINCT FROM 'tidak_perlu' OR btrim(catatan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_hr_rangkaian_butir_pj ON hr.rangkaian_butir (pj_id) WHERE hasil IS NULL;
CREATE TABLE IF NOT EXISTS hr.pola (
    id        uuid PRIMARY KEY,
    nama      text NOT NULL,
    jam       jsonb NOT NULL,
    toleransi smallint NOT NULL,
    aktif     boolean NOT NULL DEFAULT true,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT pola_isi CHECK (btrim(nama) <> '' AND jsonb_array_length(jam) = 7 AND toleransi BETWEEN 0 AND 120)
);
CREATE TABLE IF NOT EXISTS hr.pakai_pola (
    urut       bigserial PRIMARY KEY,
    id         uuid NOT NULL UNIQUE,
    lingkup    text NOT NULL,
    lingkup_id uuid,
    pola_id    uuid NOT NULL REFERENCES hr.pola (id),
    mulai      date NOT NULL,
    selesai    date,
    alasan     text NOT NULL DEFAULT '',
    oleh_nama  text NOT NULL,
    pada       timestamptz NOT NULL,
    CONSTRAINT pakai_pola_isi CHECK (lingkup IN ('semua', 'bagian', 'orang') AND (lingkup = 'semua') = (lingkup_id IS NULL) AND (selesai IS NULL OR selesai >= mulai))
);
CREATE TABLE IF NOT EXISTS hr.hadir (
    id            uuid PRIMARY KEY,
    karyawan_id   uuid NOT NULL REFERENCES hr.karyawan (id),
    tanggal       date NOT NULL,
    arah          text NOT NULL,
    sumber        text NOT NULL,
    pada          timestamptz NOT NULL,
    diterima_pada timestamptz NOT NULL,
    selisih_jam   integer,
    lat           double precision,
    lng           double precision,
    akurasi       double precision,
    lokasi        text NOT NULL DEFAULT '',
    kegiatan      text NOT NULL DEFAULT '',
    catatan       text NOT NULL DEFAULT '',
    oleh_id       text NOT NULL,
    oleh_nama     text NOT NULL,
    CONSTRAINT hadir_isi CHECK ((arah IN ('masuk', 'pulang') OR (arah = 'dilewati' AND sumber = 'mesin')) AND sumber IN ('aplikasi', 'mesin', 'petugas') AND (sumber <> 'petugas' OR btrim(catatan) <> '') AND (sumber <> 'aplikasi' OR btrim(lokasi) <> '' OR btrim(kegiatan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_hr_hadir ON hr.hadir (tanggal, karyawan_id);
CREATE INDEX IF NOT EXISTS idx_hr_hadir_orang ON hr.hadir (karyawan_id, tanggal);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_hadir_mesin ON hr.hadir (karyawan_id, pada, diterima_pada) WHERE sumber = 'mesin';
CREATE TABLE IF NOT EXISTS hr.hadir_tanya (
    id          uuid PRIMARY KEY,
    karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
    tanggal     date NOT NULL,
    jenis       text NOT NULL,
    rinci       text NOT NULL,
    catatan     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    CONSTRAINT hadir_tanya_isi CHECK (btrim(jenis) <> '' AND btrim(catatan) <> '')
);
CREATE INDEX IF NOT EXISTS idx_hr_hadir_tanya ON hr.hadir_tanya (tanggal, karyawan_id);
CREATE TABLE IF NOT EXISTS hr.ajuan (
    id           uuid PRIMARY KEY,
    nomor        text NOT NULL UNIQUE,
    karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
    jenis        text NOT NULL,
    dari         date,
    sampai       date,
    hari         integer,
    alasan       text NOT NULL,
    isi          jsonb NOT NULL DEFAULT '{}',
    pengganti_id uuid REFERENCES hr.karyawan (id),
    lampiran_id  uuid REFERENCES hr.berkas_isi (id),
    atasan_id    uuid REFERENCES hr.karyawan (id),
    status       text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    diubah_pada  timestamptz NOT NULL,
    CONSTRAINT ajuan_isi CHECK (jenis IN ('cuti', 'izin', 'sakit', 'lembur', 'data', 'surat') AND status IN ('atasan', 'hrd', 'disetujui', 'dilaporkan', 'selesai', 'ditolak', 'batal') AND btrim(alasan) <> ''
        AND (jenis IN ('data', 'surat') OR (dari IS NOT NULL AND sampai IS NOT NULL AND sampai >= dari)) AND (jenis = 'lembur' OR status NOT IN ('dilaporkan', 'selesai')) AND (jenis NOT IN ('cuti', 'izin', 'sakit') OR hari >= 1))
);
CREATE INDEX IF NOT EXISTS idx_hr_ajuan_status ON hr.ajuan (status, dari);
CREATE INDEX IF NOT EXISTS idx_hr_ajuan_orang ON hr.ajuan (karyawan_id, dari);
CREATE TABLE IF NOT EXISTS hr.ajuan_event (
    id        uuid PRIMARY KEY,
    ajuan_id  uuid NOT NULL REFERENCES hr.ajuan (id),
    langkah   text NOT NULL,
    catatan   text NOT NULL DEFAULT '',
    isi       jsonb,
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hr_ajuan_event ON hr.ajuan_event (ajuan_id, pada);
CREATE TABLE IF NOT EXISTS hr.cuti_ubah (
    id          uuid PRIMARY KEY,
    karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
    tahun       smallint NOT NULL,
    hari        integer NOT NULL,
    alasan      text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    CONSTRAINT cuti_ubah_isi CHECK (tahun BETWEEN 2020 AND 2100 AND hari <> 0 AND abs(hari) <= 365 AND btrim(alasan) <> '')
);
CREATE INDEX IF NOT EXISTS idx_hr_cuti_ubah ON hr.cuti_ubah (karyawan_id, tahun);
CREATE TABLE IF NOT EXISTS hr.surat (
    id           uuid PRIMARY KEY,
    nomor        text UNIQUE,
    jenis        text NOT NULL,
    karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
    ajuan_id     uuid REFERENCES hr.ajuan (id),
    judul        text NOT NULL,
    isi          text NOT NULL,
    tanggal      date NOT NULL,
    status       text NOT NULL DEFAULT 'draf',
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    diubah_pada  timestamptz NOT NULL,
    terbit_nama  text,
    terbit_pada  timestamptz,
    alasan_batal text NOT NULL DEFAULT '',
    CONSTRAINT surat_isi CHECK (btrim(judul) <> '' AND btrim(isi) <> '' AND status IN ('draf', 'terbit', 'batal') AND (status <> 'terbit' OR (btrim(nomor) <> '' AND nomor IS NOT NULL AND terbit_pada IS NOT NULL)) AND (status <> 'batal' OR btrim(alasan_batal) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_hr_surat ON hr.surat (karyawan_id, status);
CREATE TABLE IF NOT EXISTS hr.aduan (
    id            uuid PRIMARY KEY,
    nomor         text NOT NULL UNIQUE,
    karyawan_id   uuid NOT NULL REFERENCES hr.karyawan (id),
    pelapor_id    text NOT NULL,
    kategori      text NOT NULL,
    uraian        text NOT NULL,
    penerima_id   text NOT NULL,
    penerima_nama text NOT NULL,
    status        text NOT NULL DEFAULT 'baru',
    dibuat_pada   timestamptz NOT NULL,
    diubah_pada   timestamptz NOT NULL,
    CONSTRAINT aduan_isi CHECK (kategori IN ('atasan', 'rekan', 'keselamatan', 'penghasilan', 'pelanggaran', 'lain') AND btrim(uraian) <> '' AND status IN ('baru', 'diproses', 'selesai'))
);
CREATE INDEX IF NOT EXISTS idx_hr_aduan_penerima ON hr.aduan (penerima_id, status);
CREATE INDEX IF NOT EXISTS idx_hr_aduan_pelapor ON hr.aduan (pelapor_id);
CREATE TABLE IF NOT EXISTS hr.aduan_event (
    id        uuid PRIMARY KEY,
    aduan_id  uuid NOT NULL REFERENCES hr.aduan (id),
    status    text NOT NULL,
    catatan   text NOT NULL,
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT aduan_event_isi CHECK (btrim(catatan) <> '')
);
CREATE INDEX IF NOT EXISTS idx_hr_aduan_event ON hr.aduan_event (aduan_id, pada);
CREATE TABLE IF NOT EXISTS hr.jejak (
    id          uuid PRIMARY KEY,
    karyawan_id uuid REFERENCES hr.karyawan (id),
    jenis       text NOT NULL,
    keterangan  text NOT NULL,
    pribadi     boolean NOT NULL DEFAULT false,
    isi         jsonb,
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hr_jejak ON hr.jejak (karyawan_id, pada);
DO $hr$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT USAGE ON SCHEMA hr TO accapi_app;
    GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA hr TO accapi_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA hr TO accapi_app;
    GRANT UPDATE ON hr.bagian, hr.jabatan, hr.karyawan, hr.kode, hr.masa_kerja, hr.tugas, hr.berkas, hr.rangkaian, hr.rangkaian_butir, hr.pola, hr.pakai_pola, hr.ajuan, hr.surat, hr.aduan TO accapi_app;
    REVOKE DELETE, TRUNCATE ON ALL TABLES IN SCHEMA hr FROM accapi_app;
    REVOKE UPDATE ON hr.berkas_isi, hr.hadir, hr.hadir_tanya, hr.ajuan_event, hr.cuti_ubah, hr.aduan_event, hr.jejak FROM accapi_app;
  END IF;
END $hr$;
RESET lock_timeout;
