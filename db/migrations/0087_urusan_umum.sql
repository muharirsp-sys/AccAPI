-- 0087: Urusan Umum (owner Q468-Q534): permintaan, pembelian, barang kantor, aset, serah terima, perbaikan, kendaraan, dan hitung aset. EXPAND saja, bisa diulang.
--   Tidak ada yang ditulis ke Accurate. Nomor faktur Accurate hanya dicatat sebagai rujukan. Tidak ada baris yang dihapus aplikasi.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS umum_berkas (
    id        uuid PRIMARY KEY,
    nama      text NOT NULL,
    tipe      text NOT NULL,
    ukuran    integer NOT NULL,
    isi       bytea NOT NULL,
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT umum_berkas_isi CHECK (tipe IN ('application/pdf', 'image/jpeg', 'image/png') AND ukuran > 0)
);

CREATE TABLE IF NOT EXISTS umum_barang (
    id        uuid PRIMARY KEY,
    nama      text NOT NULL,
    jenis     text NOT NULL,
    satuan    text NOT NULL,
    lokasi    text NOT NULL DEFAULT '',
    minimum   numeric(14,2),
    ket       text NOT NULL DEFAULT '',
    aktif     boolean NOT NULL DEFAULT true,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT umum_barang_isi CHECK (btrim(nama) <> '' AND btrim(satuan) <> '' AND jenis IN ('habis', 'ulang', 'suku') AND (minimum IS NULL OR minimum >= 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_barang_nama ON umum_barang (upper(nama)) WHERE aktif;

CREATE TABLE IF NOT EXISTS umum_aset (
    id             uuid PRIMARY KEY,
    kode           text NOT NULL,
    nama           text NOT NULL,
    kelompok       text NOT NULL,
    merek          text NOT NULL DEFAULT '',
    seri           text NOT NULL DEFAULT '',
    milik          text NOT NULL,
    pemilik        text NOT NULL DEFAULT '',
    lokasi         text NOT NULL DEFAULT '',
    kondisi        text NOT NULL DEFAULT 'baik',
    kelengkapan    text NOT NULL DEFAULT '',
    perolehan      date,
    harga          numeric(18,2),
    pemasok        text NOT NULL DEFAULT '',
    faktur_no      text NOT NULL DEFAULT '',
    aset_accurate  text NOT NULL DEFAULT '',
    garansi_sampai date,
    ket            text NOT NULL DEFAULT '',
    foto_id        uuid REFERENCES umum_berkas (id),
    kendaraan_id   bigint REFERENCES kirim_kendaraan (id),
    induk_id       uuid REFERENCES umum_aset (id),
    km_pasang      integer,
    km_total       integer NOT NULL DEFAULT 0,
    minta_id       uuid,
    dibuat_nama    text NOT NULL,
    dibuat_pada    timestamptz NOT NULL,
    diubah_pada    timestamptz NOT NULL,
    CONSTRAINT umum_aset_isi CHECK (kode ~ '^AST-[0-9]{4,}$' AND btrim(nama) <> '' AND milik IN ('sendiri', 'sewa', 'titipan') AND kondisi IN ('baik', 'kurang', 'rusak', 'hilang', 'dilepas')
        AND kelompok IN ('komputer', 'ponsel', 'printer', 'mebel', 'alat', 'ac', 'kendaraan', 'ban', 'bangunan', 'lainnya') AND (harga IS NULL OR harga >= 0) AND (milik = 'sendiri' OR btrim(pemilik) <> '')
        AND (kendaraan_id IS NULL OR kelompok = 'kendaraan') AND (induk_id IS NULL OR (kelompok = 'ban' AND km_pasang IS NOT NULL AND induk_id <> id)) AND km_total >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_aset_kode ON umum_aset (kode);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_aset_seri ON umum_aset (upper(seri)) WHERE seri <> '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_aset_kendaraan ON umum_aset (kendaraan_id) WHERE kendaraan_id IS NOT NULL;

-- Serah terima dua pihak (Q498, Q499). ke_id kosong = kembali ke petugas umum. Pemegang sekarang = yang terakhir diterima.
CREATE TABLE IF NOT EXISTS umum_pegang (
    id            uuid PRIMARY KEY,
    urut          bigserial NOT NULL,
    aset_id       uuid NOT NULL REFERENCES umum_aset (id),
    dari_id       uuid,
    ke_id         uuid,
    kondisi       text NOT NULL,
    kelengkapan   text NOT NULL DEFAULT '',
    ket           text NOT NULL DEFAULT '',
    lokasi        text NOT NULL DEFAULT '',
    km            integer,
    bbm           text NOT NULL DEFAULT '',
    foto_id       uuid REFERENCES umum_berkas (id),
    kembali       date,
    status        text NOT NULL,
    oleh_id       text NOT NULL,
    oleh_nama     text NOT NULL,
    pada          timestamptz NOT NULL,
    diterima_nama text,
    diterima_pada timestamptz,
    jawab         text NOT NULL DEFAULT '',
    minta_id      uuid,
    CONSTRAINT umum_pegang_isi CHECK (kondisi IN ('baik', 'kurang', 'rusak') AND status IN ('menunggu', 'diterima', 'ditolak', 'batal') AND (status = 'menunggu') = (diterima_pada IS NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(jawab) <> '') AND (km IS NULL OR km >= 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_pegang_tunggu ON umum_pegang (aset_id) WHERE status = 'menunggu';
CREATE INDEX IF NOT EXISTS idx_umum_pegang_aset ON umum_pegang (aset_id, urut);
CREATE INDEX IF NOT EXISTS idx_umum_pegang_ke ON umum_pegang (ke_id, status);

-- Laporan rusak dan perbaikannya (Q524-Q534). Biayanya dijumlahkan dari pembelian dan suku cadang yang menunjuk ke sini, bukan diketik lagi.
CREATE TABLE IF NOT EXISTS umum_rusak (
    id             uuid PRIMARY KEY,
    nomor          text NOT NULL,
    aset_id        uuid REFERENCES umum_aset (id),
    lokasi         text NOT NULL DEFAULT '',
    gejala         text NOT NULL,
    bahaya         boolean NOT NULL DEFAULT false,
    berhenti       boolean NOT NULL DEFAULT false,
    cadangan       boolean NOT NULL DEFAULT false,
    foto_id        uuid REFERENCES umum_berkas (id),
    status         text NOT NULL DEFAULT 'dilapor',
    karyawan_id    uuid,
    oleh_id        text NOT NULL,
    oleh_nama      text NOT NULL,
    pada           timestamptz NOT NULL,
    pelaksana      text NOT NULL DEFAULT '',
    pic_id         text,
    pic_nama       text NOT NULL DEFAULT '',
    janji          date,
    sebab          text NOT NULL DEFAULT '',
    tindakan       text NOT NULL DEFAULT '',
    garansi_sampai date,
    selesai_pada   timestamptz,
    ditutup_nama   text,
    ditutup_pada   timestamptz,
    tutup_ket      text NOT NULL DEFAULT '',
    CONSTRAINT umum_rusak_isi CHECK (nomor ~ '^RK-[0-9]{4}-[0-9]{3,}$' AND btrim(gejala) <> '' AND (aset_id IS NOT NULL OR btrim(lokasi) <> '') AND status IN ('dilapor', 'ditangani', 'selesai', 'ditutup', 'batal')
        AND (status IN ('selesai', 'ditutup')) = (selesai_pada IS NOT NULL) AND (status IN ('ditutup', 'batal')) = (ditutup_pada IS NOT NULL) AND (status NOT IN ('selesai', 'ditutup') OR (btrim(sebab) <> '' AND btrim(tindakan) <> '')) AND (status <> 'batal' OR btrim(tutup_ket) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_rusak_nomor ON umum_rusak (nomor);
CREATE INDEX IF NOT EXISTS idx_umum_rusak_aset ON umum_rusak (aset_id, pada);
CREATE INDEX IF NOT EXISTS idx_umum_rusak_buka ON umum_rusak (status) WHERE status IN ('dilapor', 'ditangani', 'selesai');

-- Pembelian (Q471, Q473, Q475): satu pembelian memenuhi satu atau beberapa permintaan.
CREATE TABLE IF NOT EXISTS umum_beli (
    id          uuid PRIMARY KEY,
    nomor       text NOT NULL,
    nilai       numeric(18,2) NOT NULL,
    tawaran     jsonb NOT NULL,
    pilih       smallint NOT NULL,
    alasan      text NOT NULL DEFAULT '',
    mendesak    boolean NOT NULL DEFAULT false,
    status      text NOT NULL DEFAULT 'menunggu',
    ulang       text NOT NULL DEFAULT '',
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    putus_id    text,
    putus_nama  text,
    putus_pada  timestamptz,
    putus_ket   text NOT NULL DEFAULT '',
    atas        boolean,
    datang_pada date,
    datang_nama text,
    datang_nilai numeric(18,2),
    faktur_no   text NOT NULL DEFAULT '',
    nota_id     uuid REFERENCES umum_berkas (id),
    CONSTRAINT umum_beli_isi CHECK (nomor ~ '^BL-[0-9]{4}-[0-9]{3,}$' AND nilai > 0 AND jsonb_typeof(tawaran) = 'array' AND jsonb_array_length(tawaran) > 0 AND pilih >= 0 AND pilih < jsonb_array_length(tawaran) AND status IN ('menunggu', 'disetujui', 'datang', 'ditolak', 'batal')
        AND (status = 'menunggu') = (putus_pada IS NULL) AND (status = 'datang') = (datang_pada IS NOT NULL) AND (status = 'datang') = (datang_nilai IS NOT NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(putus_ket) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_beli_nomor ON umum_beli (nomor);

CREATE TABLE IF NOT EXISTS umum_minta (
    id          uuid PRIMARY KEY,
    nomor       text NOT NULL,
    jenis       text NOT NULL,
    barang_id   uuid REFERENCES umum_barang (id),
    rusak_id    uuid REFERENCES umum_rusak (id),
    nama        text NOT NULL,
    spek        text NOT NULL DEFAULT '',
    jumlah      numeric(14,2) NOT NULL,
    satuan      text NOT NULL DEFAULT '',
    alasan      text NOT NULL,
    sebelum     date NOT NULL,
    mendesak    text NOT NULL DEFAULT '',
    stok        boolean NOT NULL DEFAULT false,
    karyawan_id uuid,
    bagian      text NOT NULL DEFAULT '',
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    status      text NOT NULL DEFAULT 'diajukan',
    beli_id     uuid REFERENCES umum_beli (id),
    nilai       numeric(18,2),
    ket         text NOT NULL DEFAULT '',
    serah_nama  text,
    serah_pada  timestamptz,
    tutup_nama  text,
    tutup_pada  timestamptz,
    CONSTRAINT umum_minta_isi CHECK (nomor ~ '^PB-[0-9]{4}-[0-9]{3,}$' AND jenis IN ('barang', 'aset', 'jasa', 'lain') AND btrim(nama) <> '' AND jumlah > 0 AND btrim(alasan) <> '' AND status IN ('diajukan', 'dibeli', 'diserahkan', 'selesai', 'ditolak', 'batal')
        AND (status <> 'dibeli' OR beli_id IS NOT NULL) AND (status IN ('selesai', 'ditolak', 'batal')) = (tutup_pada IS NOT NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(ket) <> '') AND (barang_id IS NULL OR jenis = 'barang') AND (rusak_id IS NULL OR jenis = 'jasa') AND (nilai IS NULL OR nilai > 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_minta_nomor ON umum_minta (nomor);
CREATE INDEX IF NOT EXISTS idx_umum_minta_status ON umum_minta (status, pada);
CREATE INDEX IF NOT EXISTS idx_umum_minta_beli ON umum_minta (beli_id) WHERE beli_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_umum_minta_oleh ON umum_minta (oleh_id, pada);

-- Keluar masuk barang kantor. Sisanya = jumlah semua baris barang itu.
CREATE TABLE IF NOT EXISTS umum_gerak (
    id          uuid PRIMARY KEY,
    urut        bigserial NOT NULL,
    barang_id   uuid NOT NULL REFERENCES umum_barang (id),
    jenis       text NOT NULL,
    jumlah      numeric(14,2) NOT NULL,
    harga       numeric(18,2),
    karyawan_id uuid,
    bagian      text NOT NULL DEFAULT '',
    minta_id    uuid REFERENCES umum_minta (id),
    rusak_id    uuid REFERENCES umum_rusak (id),
    ket         text NOT NULL DEFAULT '',
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    CONSTRAINT umum_gerak_isi CHECK (jenis IN ('masuk', 'keluar', 'kembali', 'hitung') AND (jenis NOT IN ('masuk', 'kembali') OR jumlah > 0) AND (jenis <> 'keluar' OR jumlah < 0) AND (harga IS NULL OR harga >= 0) AND (jenis <> 'hitung' OR jumlah = 0 OR btrim(ket) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_umum_gerak_barang ON umum_gerak (barang_id, pada);
CREATE INDEX IF NOT EXISTS idx_umum_gerak_rusak ON umum_gerak (rusak_id) WHERE rusak_id IS NOT NULL;

-- Catatan kendaraan: pemeriksaan harian, BBM, biaya lain, dan kejadian (Q514-Q522).
CREATE TABLE IF NOT EXISTS umum_kendaraan (
    id           uuid PRIMARY KEY,
    urut         bigserial NOT NULL,
    aset_id      uuid NOT NULL REFERENCES umum_aset (id),
    jenis        text NOT NULL,
    tanggal      date NOT NULL,
    km           integer,
    layak        boolean,
    cek          jsonb,
    liter        numeric(8,2),
    harga        numeric(12,2),
    nilai        numeric(18,2),
    nota_no      text NOT NULL DEFAULT '',
    biaya        text NOT NULL DEFAULT '',
    ket          text NOT NULL DEFAULT '',
    foto_id      uuid REFERENCES umum_berkas (id),
    perjalanan_id bigint REFERENCES kirim_perjalanan (id),
    karyawan_id  uuid,
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    selesai_ket  text NOT NULL DEFAULT '',
    selesai_nama text,
    selesai_pada timestamptz,
    batal_ket    text NOT NULL DEFAULT '',
    batal_nama   text,
    batal_pada   timestamptz,
    CONSTRAINT umum_kendaraan_isi CHECK ((batal_pada IS NULL OR btrim(batal_ket) <> '') AND jenis IN ('cek', 'bbm', 'biaya', 'kejadian') AND (km IS NULL OR km >= 0) AND (jenis <> 'cek' OR (layak IS NOT NULL AND cek IS NOT NULL)) AND (jenis = 'cek' OR layak IS NULL)
        AND (jenis <> 'bbm' OR (km IS NOT NULL AND liter > 0 AND harga > 0 AND nilai > 0)) AND (jenis <> 'biaya' OR (nilai > 0 AND btrim(biaya) <> '')) AND (jenis <> 'kejadian' OR btrim(ket) <> '') AND (selesai_pada IS NULL OR (jenis = 'kejadian' AND btrim(selesai_ket) <> '')))
);
CREATE INDEX IF NOT EXISTS idx_umum_kendaraan_aset ON umum_kendaraan (aset_id, tanggal);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_kendaraan_nota ON umum_kendaraan (upper(nota_no), tanggal, nilai) WHERE nota_no <> '' AND batal_pada IS NULL;

-- Penggantian uang pribadi (Q476). Tidak masuk gaji. Dibayar Finance di luar aplikasi, nomor buktinya dicatat.
CREATE TABLE IF NOT EXISTS umum_ganti (
    id          uuid PRIMARY KEY,
    minta_id    uuid REFERENCES umum_minta (id),
    catat_id    uuid REFERENCES umum_kendaraan (id),
    karyawan_id uuid NOT NULL,
    tanggal     date NOT NULL,
    nota_no     text NOT NULL,
    nilai       numeric(18,2) NOT NULL,
    nota_id     uuid NOT NULL REFERENCES umum_berkas (id),
    ket         text NOT NULL DEFAULT '',
    status      text NOT NULL DEFAULT 'diajukan',
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    bukti_no    text NOT NULL DEFAULT '',
    putus_ket   text NOT NULL DEFAULT '',
    putus_nama  text,
    putus_pada  timestamptz,
    CONSTRAINT umum_ganti_isi CHECK (num_nonnulls(minta_id, catat_id) = 1 AND nilai > 0 AND btrim(nota_no) <> '' AND status IN ('diajukan', 'dibayar', 'ditolak') AND (status = 'diajukan') = (putus_pada IS NULL) AND (status <> 'dibayar' OR btrim(bukti_no) <> '') AND (status <> 'ditolak' OR btrim(putus_ket) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_ganti_nota ON umum_ganti (upper(nota_no), tanggal, nilai) WHERE status <> 'ditolak';

-- Aset dijual, dihibahkan, dibuang, dikembalikan, atau dinyatakan hilang (Q501, Q509).
CREATE TABLE IF NOT EXISTS umum_lepas (
    id          uuid PRIMARY KEY,
    aset_id     uuid NOT NULL REFERENCES umum_aset (id),
    cara        text NOT NULL,
    alasan      text NOT NULL,
    taksiran    numeric(18,2),
    foto_id     uuid REFERENCES umum_berkas (id),
    status      text NOT NULL DEFAULT 'menunggu',
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    putus_id    text,
    putus_nama  text,
    putus_pada  timestamptz,
    putus_ket   text NOT NULL DEFAULT '',
    nilai       numeric(18,2),
    dokumen     text NOT NULL DEFAULT '',
    selesai_nama text,
    selesai_pada timestamptz,
    CONSTRAINT umum_lepas_isi CHECK (cara IN ('jual', 'hibah', 'buang', 'hilang', 'kembali') AND btrim(alasan) <> '' AND status IN ('menunggu', 'disetujui', 'selesai', 'ditolak', 'batal') AND (status = 'menunggu') = (putus_pada IS NULL) AND (status = 'selesai') = (selesai_pada IS NOT NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(putus_ket) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_lepas_jalan ON umum_lepas (aset_id) WHERE status IN ('menunggu', 'disetujui');

-- Hitung aset (Q500). Daftar yang harus dihitung dibekukan saat dibuka.
CREATE TABLE IF NOT EXISTS umum_hitung (
    id           uuid PRIMARY KEY,
    judul        text NOT NULL,
    lokasi       text NOT NULL DEFAULT '',
    temuan       jsonb NOT NULL DEFAULT '[]',
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    ditutup_nama text,
    ditutup_pada timestamptz,
    CONSTRAINT umum_hitung_isi CHECK (btrim(judul) <> '' AND jsonb_typeof(temuan) = 'array')
);
CREATE TABLE IF NOT EXISTS umum_hitung_aset (
    hitung_id uuid NOT NULL REFERENCES umum_hitung (id),
    aset_id   uuid NOT NULL REFERENCES umum_aset (id),
    lokasi    text NOT NULL DEFAULT '',
    pegang_id uuid,
    hasil     text,
    ket       text NOT NULL DEFAULT '',
    oleh_nama text,
    pada      timestamptz,
    PRIMARY KEY (hitung_id, aset_id),
    CONSTRAINT umum_hitung_aset_isi CHECK ((hasil IS NULL OR hasil IN ('ada', 'pindah', 'orang', 'seri', 'rusak', 'tiada')) AND (hasil IS NULL) = (pada IS NULL) AND (hasil IS NULL OR hasil = 'ada' OR btrim(ket) <> ''))
);

CREATE TABLE IF NOT EXISTS umum_jejak (
    id        uuid PRIMARY KEY,
    urut      bigserial NOT NULL,
    ref_id    uuid NOT NULL,
    ket       text NOT NULL,
    isi       jsonb,
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_umum_jejak_ref ON umum_jejak (ref_id, urut);

DO $umum$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT ON umum_berkas, umum_barang, umum_aset, umum_pegang, umum_rusak, umum_beli, umum_minta, umum_gerak, umum_kendaraan, umum_ganti, umum_lepas, umum_hitung, umum_hitung_aset, umum_jejak TO accapi_app;
    GRANT UPDATE ON umum_barang, umum_aset, umum_pegang, umum_rusak, umum_beli, umum_minta, umum_kendaraan, umum_ganti, umum_lepas, umum_hitung, umum_hitung_aset TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE umum_pegang_urut_seq, umum_gerak_urut_seq, umum_kendaraan_urut_seq, umum_jejak_urut_seq TO accapi_app;
    REVOKE DELETE, TRUNCATE ON umum_berkas, umum_barang, umum_aset, umum_pegang, umum_rusak, umum_beli, umum_minta, umum_gerak, umum_kendaraan, umum_ganti, umum_lepas, umum_hitung, umum_hitung_aset, umum_jejak FROM accapi_app;
    REVOKE UPDATE ON umum_berkas, umum_gerak, umum_jejak FROM accapi_app;
  END IF;
END $umum$;
RESET lock_timeout;
