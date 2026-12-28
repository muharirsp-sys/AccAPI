-- 0088 pemasok, dokumen, ruangan, biaya rutin (owner Q478-Q491, Q521, Q535-Q543, Q734-Q742). EXPAND saja, bisa diulang.
--   pemasok_accurate = salinan daftar pemasok Accurate, kecuali pemasok_id yang ditetapkan di sini. Tidak ada yang menulis balik ke Accurate atau ke master SPPD.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS dokumen_berkas (
    id        uuid PRIMARY KEY,
    nama      text NOT NULL,
    tipe      text NOT NULL,
    ukuran    integer NOT NULL,
    sidik     text NOT NULL,
    isi       bytea NOT NULL,
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT dokumen_berkas_isi CHECK (ukuran > 0 AND sidik ~ '^[0-9a-f]{64}$')
);
CREATE INDEX IF NOT EXISTS idx_dokumen_berkas_sidik ON dokumen_berkas (sidik);

CREATE TABLE IF NOT EXISTS pemasok (
    id          uuid PRIMARY KEY,
    kode        text NOT NULL,
    nama        text NOT NULL,
    bentuk      text NOT NULL DEFAULT 'badan',
    kelompok    text NOT NULL DEFAULT 'lain',
    npwp        text NOT NULL DEFAULT '',
    alamat      text NOT NULL DEFAULT '',
    kontak      text NOT NULL DEFAULT '',
    telepon     text NOT NULL DEFAULT '',
    email       text NOT NULL DEFAULT '',
    ket         text NOT NULL DEFAULT '',
    status      text NOT NULL DEFAULT 'aktif',
    status_ket  text NOT NULL DEFAULT '',
    syarat      jsonb NOT NULL DEFAULT '[]'::jsonb,
    sah_nama    text,
    sah_pada    timestamptz,
    gabung_ke   uuid REFERENCES pemasok(id),
    dibuat_nama text NOT NULL,
    dibuat_pada timestamptz NOT NULL,
    diubah_nama text NOT NULL,
    diubah_pada timestamptz NOT NULL,
    CONSTRAINT pemasok_isi CHECK (kode ~ '^PM-[0-9]{4,}$' AND btrim(nama) <> '' AND bentuk IN ('badan', 'orang') AND kelompok IN ('principal', 'barang', 'jasa', 'sewa', 'ekspedisi', 'lain')
        AND status IN ('aktif', 'evaluasi', 'terbatas', 'tahan', 'mati') AND (status = 'aktif' OR btrim(status_ket) <> '') AND (sah_nama IS NULL) = (sah_pada IS NULL) AND gabung_ke IS DISTINCT FROM id AND jsonb_typeof(syarat) = 'array')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pemasok_kode ON pemasok (kode);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pemasok_nama ON pemasok (upper(nama)) WHERE gabung_ke IS NULL;

CREATE TABLE IF NOT EXISTS pemasok_accurate (
    id          bigint PRIMARY KEY,
    no          text NOT NULL,
    nama        text NOT NULL,
    kategori    text NOT NULL DEFAULT '',
    cabang      text NOT NULL DEFAULT '',
    npwp        text NOT NULL DEFAULT '',
    alamat      text NOT NULL DEFAULT '',
    telepon     text NOT NULL DEFAULT '',
    hari_bayar  integer,
    berhenti    boolean NOT NULL DEFAULT false,
    bank        jsonb NOT NULL DEFAULT '[]'::jsonb,
    hilang      boolean NOT NULL DEFAULT false,
    diubah      text NOT NULL DEFAULT '',
    dibaca_pada timestamptz NOT NULL,
    pemasok_id  uuid NOT NULL REFERENCES pemasok(id)
);
CREATE INDEX IF NOT EXISTS idx_pemasok_accurate ON pemasok_accurate (pemasok_id);
CREATE INDEX IF NOT EXISTS idx_pemasok_accurate_nama ON pemasok_accurate (nama);

-- Yang harus diputuskan orang lain: rekening baru, penggabungan, dan pemasok baru.
CREATE TABLE IF NOT EXISTS pemasok_usul (
    id          uuid PRIMARY KEY,
    pemasok_id  uuid NOT NULL REFERENCES pemasok(id),
    jenis       text NOT NULL,
    isi         jsonb NOT NULL,
    alasan      text NOT NULL,
    berkas_id   uuid REFERENCES dokumen_berkas(id),
    status      text NOT NULL DEFAULT 'menunggu',
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    putus_id    text,
    putus_nama  text,
    putus_pada  timestamptz,
    putus_ket   text NOT NULL DEFAULT '',
    CONSTRAINT pemasok_usul_isi CHECK (jenis IN ('periksa', 'rekening', 'gabung') AND status IN ('menunggu', 'sah', 'ditolak', 'batal') AND (status = 'menunggu') = (putus_pada IS NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(putus_ket) <> '') AND (status <> 'sah' OR putus_id <> oleh_id))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pemasok_usul_jalan ON pemasok_usul (pemasok_id, jenis) WHERE status = 'menunggu';

CREATE TABLE IF NOT EXISTS pemasok_rekening (
    id          uuid PRIMARY KEY,
    pemasok_id  uuid NOT NULL REFERENCES pemasok(id),
    bank        text NOT NULL,
    nomor       text NOT NULL,
    atas_nama   text NOT NULL,
    mulai       date NOT NULL,
    selesai     date,
    usul_id     uuid NOT NULL REFERENCES pemasok_usul(id),
    CONSTRAINT pemasok_rekening_isi CHECK (btrim(bank) <> '' AND nomor ~ '^[0-9]{5,30}$' AND btrim(atas_nama) <> '' AND (selesai IS NULL OR selesai >= mulai))
);
CREATE INDEX IF NOT EXISTS idx_pemasok_rekening ON pemasok_rekening (pemasok_id);

-- Satu baris = satu versi. `rangkai` sama untuk semua versi dokumen yang sama.
CREATE TABLE IF NOT EXISTS dokumen (
    id          uuid PRIMARY KEY,
    rangkai     uuid NOT NULL,
    versi       integer NOT NULL DEFAULT 1,
    nomor       text NOT NULL,
    jenis       text NOT NULL,
    judul       text NOT NULL,
    nomor_asli  text NOT NULL DEFAULT '',
    dari        text NOT NULL DEFAULT '',
    untuk       text NOT NULL DEFAULT '',
    tanggal     date NOT NULL,
    mulai       date,
    sampai      date,
    tanpa_batas boolean NOT NULL DEFAULT false,
    bagian      text NOT NULL DEFAULT '',
    pic_id      uuid,
    rahasia     boolean NOT NULL DEFAULT false,
    nilai       numeric(18, 2),
    ringkas     jsonb NOT NULL DEFAULT '{}'::jsonb,
    evaluasi    date,
    ket         text NOT NULL DEFAULT '',
    pemasok_id  uuid REFERENCES pemasok(id),
    aset_id     uuid REFERENCES umum_aset(id),
    simpan_di   text NOT NULL DEFAULT '',
    pinjam_id   uuid,
    pinjam_pada timestamptz,
    pinjam_ket  text NOT NULL DEFAULT '',
    berkas_id   uuid REFERENCES dokumen_berkas(id),
    status      text NOT NULL DEFAULT 'diterima',
    status_ket  text NOT NULL DEFAULT '',
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    diubah_nama text NOT NULL,
    diubah_pada timestamptz NOT NULL,
    putus_id    text,
    putus_nama  text,
    putus_pada  timestamptz,
    CONSTRAINT dokumen_isi CHECK (nomor ~ '^DK-[0-9]{4}-[0-9]{3,}$' AND versi > 0 AND btrim(judul) <> '' AND jenis IN ('kontrak', 'izin', 'kendaraan', 'asuransi', 'langganan', 'masuk', 'keluar', 'kebijakan', 'lain') AND (sampai IS NULL OR mulai IS NULL OR sampai >= mulai) AND NOT (tanpa_batas AND sampai IS NOT NULL) AND (nilai IS NULL OR nilai >= 0)
        AND status IN ('diterima', 'berlaku', 'diganti', 'berakhir', 'ditolak', 'batal') AND (status NOT IN ('ditolak', 'batal', 'berakhir') OR btrim(status_ket) <> '') AND (pinjam_id IS NULL) = (pinjam_pada IS NULL) AND jsonb_typeof(ringkas) = 'object')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_versi ON dokumen (rangkai, versi);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_berlaku ON dokumen (rangkai) WHERE status = 'berlaku';
CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_tunggu ON dokumen (rangkai) WHERE status = 'diterima';
CREATE INDEX IF NOT EXISTS idx_dokumen_sampai ON dokumen (sampai) WHERE status = 'berlaku';

ALTER TABLE umum_aset ADD COLUMN IF NOT EXISTS bisa_dipesan boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS umum_ruang (
    id          uuid PRIMARY KEY,
    nama        text NOT NULL,
    kapasitas   integer,
    pic_id      uuid,
    bisa_dipesan boolean NOT NULL DEFAULT false,
    ket         text NOT NULL DEFAULT '',
    aktif       boolean NOT NULL DEFAULT true,
    diubah_nama text NOT NULL,
    diubah_pada timestamptz NOT NULL,
    CONSTRAINT umum_ruang_isi CHECK (btrim(nama) <> '' AND (kapasitas IS NULL OR kapasitas > 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_ruang_nama ON umum_ruang (upper(nama)) WHERE aktif;

CREATE TABLE IF NOT EXISTS umum_pesan (
    id          uuid PRIMARY KEY,
    ruang_id    uuid REFERENCES umum_ruang(id),
    aset_id     uuid REFERENCES umum_aset(id),
    mulai       timestamptz NOT NULL,
    selesai     timestamptz NOT NULL,
    keperluan   text NOT NULL,
    karyawan_id uuid NOT NULL,
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    status      text NOT NULL DEFAULT 'dipesan',
    tutup_ket   text NOT NULL DEFAULT '',
    tutup_nama  text,
    tutup_pada  timestamptz,
    CONSTRAINT umum_pesan_isi CHECK (num_nonnulls(ruang_id, aset_id) = 1 AND selesai > mulai AND btrim(keperluan) <> '' AND status IN ('dipesan', 'batal', 'kembali') AND (status = 'dipesan') = (tutup_pada IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_umum_pesan_ruang ON umum_pesan (ruang_id, mulai) WHERE status = 'dipesan';
CREATE INDEX IF NOT EXISTS idx_umum_pesan_aset ON umum_pesan (aset_id, mulai) WHERE status = 'dipesan';

CREATE TABLE IF NOT EXISTS umum_cek (
    id          uuid PRIMARY KEY,
    nama        text NOT NULL,
    lokasi      text NOT NULL,
    butir       jsonb NOT NULL,
    tiap        integer NOT NULL,
    mulai       date NOT NULL,
    pic_id      uuid,
    aktif       boolean NOT NULL DEFAULT true,
    diubah_nama text NOT NULL,
    diubah_pada timestamptz NOT NULL,
    CONSTRAINT umum_cek_isi_sah CHECK (btrim(nama) <> '' AND btrim(lokasi) <> '' AND jsonb_typeof(butir) = 'array' AND jsonb_array_length(butir) BETWEEN 1 AND 40 AND tiap BETWEEN 1 AND 365)
);
CREATE TABLE IF NOT EXISTS umum_cek_isi (
    id        uuid PRIMARY KEY,
    cek_id    uuid NOT NULL REFERENCES umum_cek(id),
    tanggal   date NOT NULL,
    hasil     jsonb NOT NULL,
    foto_id   uuid REFERENCES umum_berkas(id),
    rusak_id  uuid REFERENCES umum_rusak(id),
    ket       text NOT NULL DEFAULT '',
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT umum_cek_isi_hasil CHECK (jsonb_typeof(hasil) = 'array')
);
CREATE INDEX IF NOT EXISTS idx_umum_cek_isi ON umum_cek_isi (cek_id, tanggal);

-- Nilainya dibaca dari jurnal biaya Accurate menurut `akun` dan `kata`; pemakaian (kWh, m3) dicatat petugas.
CREATE TABLE IF NOT EXISTS umum_rutin (
    id          uuid PRIMARY KEY,
    nama        text NOT NULL,
    kelompok    text NOT NULL,
    pemasok_id  uuid REFERENCES pemasok(id),
    dokumen_id  uuid REFERENCES dokumen(id),
    tiap        integer NOT NULL DEFAULT 1,
    tanggal     integer NOT NULL,
    mulai       date NOT NULL,
    sampai      date,
    perkiraan   numeric(18, 2),
    akun        text NOT NULL DEFAULT '',
    kata        text NOT NULL DEFAULT '',
    satuan      text NOT NULL DEFAULT '',
    pic_id      uuid,
    ket         text NOT NULL DEFAULT '',
    aktif       boolean NOT NULL DEFAULT true,
    diubah_nama text NOT NULL,
    diubah_pada timestamptz NOT NULL,
    CONSTRAINT umum_rutin_sah CHECK (btrim(nama) <> '' AND kelompok IN ('listrik', 'komunikasi', 'fasilitas', 'sewa', 'langganan', 'perawatan', 'administrasi') AND tiap IN (1, 2, 3, 6, 12) AND tanggal BETWEEN 1 AND 31 AND (sampai IS NULL OR sampai >= mulai) AND (perkiraan IS NULL OR perkiraan > 0) AND (kata = '' OR akun <> ''))
);
CREATE TABLE IF NOT EXISTS umum_rutin_isi (
    id        uuid PRIMARY KEY,
    rutin_id  uuid NOT NULL REFERENCES umum_rutin(id),
    bulan     text NOT NULL,
    nilai     numeric(18, 2),
    pakai     numeric(18, 2),
    bukti     text NOT NULL DEFAULT '',
    foto_id   uuid REFERENCES umum_berkas(id),
    ket       text NOT NULL DEFAULT '',
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT umum_rutin_isi_sah CHECK (bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND num_nonnulls(nilai, pakai) > 0 AND (nilai IS NULL OR nilai > 0) AND (pakai IS NULL OR pakai >= 0) AND (nilai IS NULL OR btrim(bukti) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_rutin_isi ON umum_rutin_isi (rutin_id, bulan);

DO $pemasok$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT ON dokumen_berkas, pemasok, pemasok_accurate, pemasok_usul, pemasok_rekening, dokumen, umum_ruang, umum_pesan, umum_cek, umum_cek_isi, umum_rutin, umum_rutin_isi TO accapi_app;
    GRANT UPDATE ON pemasok, pemasok_accurate, pemasok_usul, pemasok_rekening, dokumen, umum_ruang, umum_pesan, umum_cek, umum_rutin, umum_rutin_isi TO accapi_app;
    REVOKE DELETE, TRUNCATE ON dokumen_berkas, pemasok, pemasok_accurate, pemasok_usul, pemasok_rekening, dokumen, umum_ruang, umum_pesan, umum_cek, umum_cek_isi, umum_rutin, umum_rutin_isi FROM accapi_app;
    REVOKE UPDATE ON dokumen_berkas, umum_cek_isi FROM accapi_app;
  END IF;
END $pemasok$;
RESET lock_timeout;
