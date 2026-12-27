-- 0083: Tutup buku dan pemeriksaan (owner Q552-Q633). EXPAND saja, bisa diulang.
--   Salinan Accurate (boleh diganti isinya): akun_saldo = saldo semua akun tiap hari, karena Accurate hanya menyediakan saldo hari ini; jurnal_daftar = semua jurnal per tanggal; jurnal_isi = baris jurnal yang bukan transaksi rutin; jurnal_hari = tanggal yang daftarnya sudah terbaca semua.
--   Hitungan (boleh dihitung ulang): cocok_buku = saldo akun dibanding rinciannya; uji_hasil = transaksi yang perlu diperiksa.
--   Catatan sistem dan orang (tidak pernah dihapus): sisanya.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS akun_saldo (
    tanggal     date NOT NULL,
    akun        text NOT NULL,
    nama        text NOT NULL,
    jenis       text NOT NULL,
    saldo       numeric(18,2) NOT NULL,
    dibaca_pada timestamptz NOT NULL,
    PRIMARY KEY (tanggal, akun)
);
CREATE TABLE IF NOT EXISTS jurnal_daftar (
    id          bigint PRIMARY KEY,
    tanggal     date NOT NULL,
    nomor       text NOT NULL,
    jenis       text NOT NULL,
    divisi      text NOT NULL DEFAULT '',
    total       numeric(18,2) NOT NULL,
    ket         text NOT NULL DEFAULT '',
    dibuat_pada timestamptz,
    diubah_pada timestamptz,
    isi_total   numeric(18,2),
    dibaca_pada timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jurnal_daftar_tanggal ON jurnal_daftar (tanggal, jenis);
CREATE INDEX IF NOT EXISTS idx_jurnal_daftar_nomor ON jurnal_daftar (nomor);
CREATE TABLE IF NOT EXISTS jurnal_isi (
    jurnal_id bigint NOT NULL REFERENCES jurnal_daftar (id) ON DELETE CASCADE,
    urut      integer NOT NULL,
    akun      text NOT NULL,
    nilai     numeric(18,2) NOT NULL,
    PRIMARY KEY (jurnal_id, urut)
);
CREATE INDEX IF NOT EXISTS idx_jurnal_isi_akun ON jurnal_isi (akun);
CREATE TABLE IF NOT EXISTS jurnal_hari (
    tanggal     date PRIMARY KEY,
    jumlah      integer NOT NULL,
    dibaca_pada timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS cocok_buku (
    tanggal       date NOT NULL,
    jenis         text NOT NULL,
    kunci         text NOT NULL DEFAULT '',
    nama          text NOT NULL,
    buku          numeric(18,2) NOT NULL,
    rinci         numeric(18,2) NOT NULL,
    dihitung_pada timestamptz NOT NULL,
    PRIMARY KEY (tanggal, jenis, kunci)
);
CREATE TABLE IF NOT EXISTS uji_hasil (
    uji      text NOT NULL,
    kunci    text NOT NULL,
    judul    text NOT NULL,
    rincian  text NOT NULL,
    bagian   text NOT NULL,
    nilai    numeric(18,2),
    tanggal  date NOT NULL,
    tautan   text,
    sidik    text NOT NULL,
    pertama  timestamptz NOT NULL,
    terakhir timestamptz NOT NULL,
    PRIMARY KEY (uji, kunci)
);
CREATE TABLE IF NOT EXISTS jurnal_ubah (
    id           bigserial PRIMARY KEY,
    jurnal_id    bigint NOT NULL,
    nomor        text NOT NULL,
    jenis        text NOT NULL,
    divisi       text NOT NULL DEFAULT '',
    tanggal      date NOT NULL,
    tanggal_baru date,
    semula       numeric(18,2),
    menjadi      numeric(18,2),
    diubah_pada  timestamptz,
    dilihat_pada timestamptz NOT NULL,
    CONSTRAINT jurnal_ubah_jenis CHECK (jenis IN ('masuk', 'ubah', 'pindah', 'hapus'))
);
CREATE INDEX IF NOT EXISTS idx_jurnal_ubah_tanggal ON jurnal_ubah (tanggal, id);
CREATE TABLE IF NOT EXISTS cocok_catatan (
    id        uuid PRIMARY KEY,
    jenis     text NOT NULL,
    kunci     text NOT NULL DEFAULT '',
    selisih   numeric(18,2) NOT NULL,
    sebab     text NOT NULL,
    pic       text NOT NULL,
    target    date NOT NULL,
    bukti     text NOT NULL DEFAULT '',
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT cocok_catatan_isi CHECK (btrim(sebab) <> '' AND btrim(pic) <> '')
);
CREATE INDEX IF NOT EXISTS idx_cocok_catatan ON cocok_catatan (jenis, kunci, pada);
CREATE TABLE IF NOT EXISTS tutup_isi (
    id         uuid PRIMARY KEY,
    bulan      text NOT NULL,
    syarat     text NOT NULL,
    hasil      text NOT NULL,
    sidik      text NOT NULL DEFAULT '',
    nilai      numeric(18,2),
    penjelasan text NOT NULL,
    risiko     text NOT NULL DEFAULT '',
    bukti      text NOT NULL DEFAULT '',
    pic        text NOT NULL DEFAULT '',
    target     date,
    oleh_id    text NOT NULL,
    oleh_nama  text NOT NULL,
    pada       timestamptz NOT NULL,
    CONSTRAINT tutup_isi_hasil CHECK (hasil IN ('selesai', 'dikecualikan', 'dicabut') AND btrim(penjelasan) <> '' AND bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    CONSTRAINT tutup_isi_kecuali CHECK (hasil <> 'dikecualikan' OR (btrim(risiko) <> '' AND btrim(pic) <> '' AND target IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_tutup_isi ON tutup_isi (bulan, syarat, pada);
CREATE TABLE IF NOT EXISTS tutup_buku_event (
    id        uuid PRIMARY KEY,
    masa      text NOT NULL,
    jenis     text NOT NULL,
    alasan    text NOT NULL DEFAULT '',
    isi       jsonb,
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT tutup_buku_event_jenis CHECK (jenis IN ('ajukan', 'sahkan', 'tolak', 'buka') AND (jenis NOT IN ('tolak', 'buka') OR btrim(alasan) <> '')),
    CONSTRAINT tutup_buku_event_masa CHECK (masa ~ '^[0-9]{4}(-(0[1-9]|1[0-2])|-K[1-4])?$')
);
CREATE INDEX IF NOT EXISTS idx_tutup_buku_event ON tutup_buku_event (masa, pada);
CREATE TABLE IF NOT EXISTS jurnal_periksa (
    id        uuid PRIMARY KEY,
    jurnal_id bigint NOT NULL,
    nomor     text NOT NULL,
    sidik     text NOT NULL,
    hasil     text NOT NULL,
    catatan   text NOT NULL DEFAULT '',
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT jurnal_periksa_hasil CHECK (hasil IN ('sesuai', 'salah') AND (hasil = 'sesuai' OR btrim(catatan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_jurnal_periksa ON jurnal_periksa (jurnal_id, pada);
CREATE TABLE IF NOT EXISTS jurnal_rancang (
    id            uuid PRIMARY KEY,
    asal          text NOT NULL DEFAULT '',
    tanggal       date NOT NULL,
    divisi        text NOT NULL,
    keterangan    text NOT NULL,
    alasan        text NOT NULL,
    bukti         text NOT NULL DEFAULT '',
    baris         jsonb NOT NULL,
    nilai         numeric(18,2) NOT NULL,
    status        text NOT NULL DEFAULT 'usulan',
    usul_id       text NOT NULL,
    usul_nama     text NOT NULL,
    usul_pada     timestamptz NOT NULL,
    putus_nama    text,
    putus_pada    timestamptz,
    putus_alasan  text NOT NULL DEFAULT '',
    nomor_jurnal  text NOT NULL DEFAULT '',
    buku_nama     text,
    buku_pada     timestamptz,
    CONSTRAINT jurnal_rancang_isi CHECK (btrim(keterangan) <> '' AND btrim(alasan) <> '' AND nilai > 0 AND status IN ('usulan', 'disetujui', 'ditolak', 'dibukukan', 'batal')),
    CONSTRAINT jurnal_rancang_putus CHECK (status IN ('usulan', 'batal') OR (putus_nama IS NOT NULL AND putus_pada IS NOT NULL)),
    CONSTRAINT jurnal_rancang_buku CHECK (status <> 'dibukukan' OR (btrim(nomor_jurnal) <> '' AND buku_pada IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_jurnal_rancang_status ON jurnal_rancang (status, tanggal);
CREATE TABLE IF NOT EXISTS akun_aturan (
    id           uuid PRIMARY KEY,
    kata         text NOT NULL,
    divisi       text NOT NULL DEFAULT '',
    akun         text NOT NULL,
    alasan       text NOT NULL,
    mulai        date NOT NULL,
    sampai       date,
    status       text NOT NULL DEFAULT 'usulan',
    usul_id      text NOT NULL,
    usul_nama    text NOT NULL,
    usul_pada    timestamptz NOT NULL,
    putus_nama   text,
    putus_pada   timestamptz,
    putus_alasan text NOT NULL DEFAULT '',
    CONSTRAINT akun_aturan_isi CHECK (btrim(kata) <> '' AND btrim(akun) <> '' AND btrim(alasan) <> '' AND status IN ('usulan', 'berlaku', 'ditolak') AND (sampai IS NULL OR sampai >= mulai)),
    CONSTRAINT akun_aturan_putus CHECK (status = 'usulan' OR (putus_nama IS NOT NULL AND putus_pada IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS temuan (
    id              uuid PRIMARY KEY,
    nomor           text NOT NULL UNIQUE,
    judul           text NOT NULL,
    uraian          text NOT NULL,
    bagian          text NOT NULL,
    terkait         jsonb NOT NULL DEFAULT '[]'::jsonb,
    sumber          text NOT NULL DEFAULT '',
    rahasia         boolean NOT NULL DEFAULT false,
    status          text NOT NULL DEFAULT 'indikasi',
    pic_id          text,
    pic_nama        text NOT NULL DEFAULT '',
    pemeriksa_id    text NOT NULL,
    pemeriksa_nama  text NOT NULL,
    target          date,
    nilai_transaksi numeric(18,2),
    nilai_selisih   numeric(18,2),
    kemungkinan     numeric(18,2),
    terbukti        numeric(18,2),
    kembali         numeric(18,2),
    hasil           text,
    sebelum_id      uuid REFERENCES temuan (id),
    dibuat_pada     timestamptz NOT NULL,
    diubah_pada     timestamptz NOT NULL,
    ditutup_pada    timestamptz,
    CONSTRAINT temuan_isi CHECK (btrim(judul) <> '' AND btrim(uraian) <> '' AND btrim(bagian) <> '' AND status IN ('indikasi', 'terbukti', 'dijelaskan', 'perbaikan', 'diuji', 'selesai', 'bukan')),
    CONSTRAINT temuan_tutup CHECK (status NOT IN ('selesai', 'bukan') OR (hasil IS NOT NULL AND ditutup_pada IS NOT NULL)),
    CONSTRAINT temuan_pic CHECK (status IN ('indikasi', 'bukan') OR pic_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_temuan_status ON temuan (status, target);
CREATE TABLE IF NOT EXISTS temuan_event (
    id        uuid PRIMARY KEY,
    temuan_id uuid NOT NULL REFERENCES temuan (id),
    jenis     text NOT NULL,
    catatan   text NOT NULL,
    isi       jsonb,
    foto      text,
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT temuan_event_isi CHECK (btrim(jenis) <> '' AND btrim(catatan) <> '')
);
CREATE INDEX IF NOT EXISTS idx_temuan_event ON temuan_event (temuan_id, pada);
CREATE TABLE IF NOT EXISTS uji_putusan (
    id        uuid PRIMARY KEY,
    uji       text NOT NULL,
    kunci     text NOT NULL,
    sidik     text NOT NULL,
    hasil     text NOT NULL,
    alasan    text NOT NULL,
    temuan_id uuid REFERENCES temuan (id),
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT uji_putusan_isi CHECK (btrim(alasan) <> '' AND hasil IN ('sah', 'input', 'sistem', 'pengecualian', 'dokumen', 'temuan') AND (hasil <> 'temuan' OR temuan_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_uji_putusan ON uji_putusan (uji, kunci, pada);
CREATE TABLE IF NOT EXISTS periksa (
    id           uuid PRIMARY KEY,
    jenis        text NOT NULL,
    judul        text NOT NULL,
    lingkup      text NOT NULL,
    bagian       text NOT NULL,
    jadwal       date NOT NULL,
    status       text NOT NULL DEFAULT 'rencana',
    ringkasan    text NOT NULL DEFAULT '',
    dibuat_id    text NOT NULL,
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    selesai_nama text,
    selesai_pada timestamptz,
    CONSTRAINT periksa_isi CHECK (jenis IN ('sampel', 'mendadak', 'rutin') AND btrim(judul) <> '' AND btrim(lingkup) <> '' AND btrim(bagian) <> '' AND status IN ('rencana', 'berjalan', 'selesai', 'batal')),
    CONSTRAINT periksa_tutup CHECK (status NOT IN ('selesai', 'batal') OR (btrim(ringkasan) <> '' AND selesai_nama IS NOT NULL AND selesai_pada IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_periksa_status ON periksa (status, jadwal);
CREATE TABLE IF NOT EXISTS periksa_butir (
    id         uuid PRIMARY KEY,
    periksa_id uuid NOT NULL REFERENCES periksa (id),
    urut       integer NOT NULL,
    rujukan    text NOT NULL,
    keterangan text NOT NULL DEFAULT '',
    nilai      numeric(18,2),
    alasan     text NOT NULL,
    hasil      text NOT NULL DEFAULT 'belum',
    catatan    text NOT NULL DEFAULT '',
    foto       text,
    oleh_id    text,
    oleh_nama  text,
    pada       timestamptz,
    CONSTRAINT periksa_butir_isi CHECK (btrim(rujukan) <> '' AND btrim(alasan) <> '' AND hasil IN ('belum', 'sesuai', 'tidak') AND (hasil = 'belum' OR oleh_nama IS NOT NULL) AND (hasil <> 'tidak' OR btrim(catatan) <> '')),
    UNIQUE (periksa_id, urut)
);
CREATE INDEX IF NOT EXISTS idx_periksa_butir_rujukan ON periksa_butir (rujukan);
CREATE TABLE IF NOT EXISTS risiko (
    id           uuid PRIMARY KEY,
    kategori     text NOT NULL,
    uraian       text NOT NULL,
    akibat       text NOT NULL,
    pic          text NOT NULL,
    peluang      smallint NOT NULL,
    dampak       smallint NOT NULL,
    tindakan     text NOT NULL,
    sisa_peluang smallint NOT NULL,
    sisa_dampak  smallint NOT NULL,
    ukuran       text NOT NULL DEFAULT '',
    batas        numeric(18,4),
    tinjau       date NOT NULL,
    status       text NOT NULL DEFAULT 'aktif',
    catatan      text NOT NULL DEFAULT '',
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    diubah_nama  text NOT NULL,
    diubah_pada  timestamptz NOT NULL,
    CONSTRAINT risiko_isi CHECK (btrim(uraian) <> '' AND btrim(akibat) <> '' AND btrim(pic) <> '' AND btrim(tindakan) <> '' AND peluang BETWEEN 1 AND 5 AND dampak BETWEEN 1 AND 5 AND sisa_peluang BETWEEN 1 AND 5 AND sisa_dampak BETWEEN 1 AND 5 AND status IN ('aktif', 'selesai') AND (status = 'aktif' OR btrim(catatan) <> ''))
);
CREATE TABLE IF NOT EXISTS kewajiban (
    id           uuid PRIMARY KEY,
    kategori     text NOT NULL,
    nama         text NOT NULL,
    jatuh_tempo  date NOT NULL,
    ulang        text NOT NULL DEFAULT 'tidak',
    ingat_hari   integer NOT NULL DEFAULT 14,
    pic          text NOT NULL,
    rujukan      text NOT NULL DEFAULT '',
    tahan        boolean NOT NULL DEFAULT false,
    status       text NOT NULL DEFAULT 'aktif',
    catatan      text NOT NULL DEFAULT '',
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    diubah_nama  text NOT NULL,
    diubah_pada  timestamptz NOT NULL,
    CONSTRAINT kewajiban_isi CHECK (btrim(nama) <> '' AND btrim(pic) <> '' AND ulang IN ('tidak', 'bulan', 'triwulan', 'tahun') AND ingat_hari BETWEEN 0 AND 365 AND status IN ('aktif', 'selesai'))
);
CREATE TABLE IF NOT EXISTS laporan_periksa (
    id        uuid PRIMARY KEY,
    bulan     text NOT NULL,
    isi       jsonb NOT NULL,
    catatan   text NOT NULL,
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT laporan_periksa_isi CHECK (bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND btrim(catatan) <> '')
);
CREATE INDEX IF NOT EXISTS idx_laporan_periksa ON laporan_periksa (bulan, pada);
DO $buku$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON akun_saldo, jurnal_daftar, jurnal_isi, jurnal_hari, cocok_buku, uji_hasil TO accapi_app;
    GRANT SELECT, INSERT ON jurnal_ubah, cocok_catatan, tutup_isi, tutup_buku_event, jurnal_periksa, temuan_event, uji_putusan, laporan_periksa TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE jurnal_ubah_id_seq TO accapi_app;
    GRANT SELECT, INSERT, UPDATE ON jurnal_rancang, akun_aturan, temuan, periksa, periksa_butir, risiko, kewajiban TO accapi_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON jurnal_ubah, cocok_catatan, tutup_isi, tutup_buku_event, jurnal_periksa, temuan_event, uji_putusan, laporan_periksa FROM accapi_app;
    REVOKE DELETE, TRUNCATE ON jurnal_rancang, akun_aturan, temuan, periksa, periksa_butir, risiko, kewajiban FROM accapi_app;
    REVOKE TRUNCATE ON akun_saldo, jurnal_daftar, jurnal_isi, jurnal_hari, cocok_buku, uji_hasil FROM accapi_app;
  END IF;
END $buku$;
RESET lock_timeout;
