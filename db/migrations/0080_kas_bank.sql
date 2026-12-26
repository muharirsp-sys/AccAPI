-- 0080: Kas dan Bank (owner Q109-Q112, Q141-Q142, Q304-Q314, Q576). EXPAND saja, bisa diulang.
--   Salinan Accurate (aplikasi boleh mengganti isinya): kas_saldo = saldo buku tiap akun kas dan bank per hari; kas_utang = faktur pembelian; kas_bayar = pembayaran pembelian. kas_ajuan = pengajuan pembayaran (SPPD) dari layar Pembayaran.
--   Hitungan (boleh dihitung ulang): kas_kebiasaan = umur faktur saat toko membayar; kas_ramal = perkiraan penerimaan per hari dasar, siapa '' = semua toko; kas_modal = modal kerja per divisi per bulan.
--   Catatan orang (tidak pernah dihapus): kas_konfirmasi = saldo rekening koran atau hitung fisik; kas_rencana = pengeluaran dan penerimaan lain; mutasi_* = berkas bank, barisnya, dan pasangannya.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS kas_saldo (
    tanggal     date NOT NULL,
    akun        text NOT NULL,
    nama        text NOT NULL,
    saldo       numeric(18,2) NOT NULL,
    dibaca_pada timestamptz NOT NULL,
    CONSTRAINT kas_saldo_pkey PRIMARY KEY (tanggal, akun)
);
CREATE TABLE IF NOT EXISTS kas_utang (
    id          bigint PRIMARY KEY,
    nomor       text NOT NULL,
    tanggal     date NOT NULL,
    jatuh_tempo date NOT NULL,
    pemasok     text NOT NULL,
    nilai       numeric(18,2) NOT NULL,
    sisa        numeric(18,2) NOT NULL,
    dibaca_pada timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kas_utang_sisa ON kas_utang (jatuh_tempo) WHERE sisa > 0;
CREATE TABLE IF NOT EXISTS kas_bayar (
    id          bigint PRIMARY KEY,
    nomor       text NOT NULL,
    tanggal     date NOT NULL,
    akun        text NOT NULL,
    pemasok     text NOT NULL,
    nilai       numeric(18,2) NOT NULL,
    dibaca_pada timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kas_bayar_tanggal ON kas_bayar (tanggal);
CREATE TABLE IF NOT EXISTS kas_ajuan (
    id          text PRIMARY KEY,
    nomor       text NOT NULL,
    jenis       text NOT NULL,
    principal   text NOT NULL,
    tanggal     date NOT NULL,
    nilai       numeric(18,2) NOT NULL,
    ditransfer  boolean NOT NULL,
    sppd        text NOT NULL DEFAULT '',
    bayar_nomor text NOT NULL DEFAULT '',
    dibukukan   boolean NOT NULL DEFAULT false,
    muka        boolean NOT NULL DEFAULT false,
    dibaca_pada timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS kas_kebiasaan (
    customer_no text PRIMARY KEY,
    faktur      integer NOT NULL,
    umur_awal   integer NOT NULL,
    umur        integer NOT NULL,
    umur_akhir  integer NOT NULL,
    lewat       integer NOT NULL,
    dihitung_pada timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS kas_ramal (
    dasar date NOT NULL,
    siapa text NOT NULL,
    hari  date NOT NULL,
    lama  numeric(18,2) NOT NULL,
    tepat numeric(18,2) NOT NULL,
    baru  numeric(18,2) NOT NULL,
    CONSTRAINT kas_ramal_pkey PRIMARY KEY (dasar, siapa, hari),
    CONSTRAINT kas_ramal_isi CHECK (hari > dasar AND lama >= 0 AND tepat >= 0 AND baru >= 0)
);
CREATE TABLE IF NOT EXISTS kas_modal (
    bulan      text NOT NULL,
    divisi     text NOT NULL,
    piutang    numeric(18,2) NOT NULL,
    penjualan  numeric(18,2) NOT NULL,
    persediaan numeric(18,2) NOT NULL,
    pokok      numeric(18,2) NOT NULL,
    utang      numeric(18,2) NOT NULL,
    pembelian  numeric(18,2) NOT NULL,
    dihitung_pada timestamptz NOT NULL,
    CONSTRAINT kas_modal_pkey PRIMARY KEY (bulan, divisi),
    CONSTRAINT kas_modal_isi CHECK (bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
CREATE TABLE IF NOT EXISTS mutasi_berkas (
    id          bigserial PRIMARY KEY,
    akun        text NOT NULL,
    nama        text NOT NULL,
    sidik       text NOT NULL,
    dari        date NOT NULL,
    sampai      date NOT NULL,
    saldo_awal  numeric(18,2),
    saldo_akhir numeric(18,2),
    baris       integer NOT NULL,
    baru        integer NOT NULL,
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    batal_nama  text,
    batal_pada  timestamptz,
    batal_alasan text NOT NULL DEFAULT '',
    CONSTRAINT mutasi_berkas_isi CHECK (dari <= sampai AND baris > 0 AND baru >= 0 AND (batal_pada IS NULL) = (batal_nama IS NULL) AND (batal_pada IS NULL OR btrim(batal_alasan) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mutasi_berkas ON mutasi_berkas (akun, sidik) WHERE batal_pada IS NULL;
CREATE TABLE IF NOT EXISTS mutasi_bank (
    id        bigserial PRIMARY KEY,
    berkas_id bigint NOT NULL REFERENCES mutasi_berkas (id),
    akun      text NOT NULL,
    tanggal   date NOT NULL,
    ket       text NOT NULL,
    nilai     numeric(18,2) NOT NULL,
    saldo     numeric(18,2),
    urut      integer NOT NULL,
    sidik     text NOT NULL,
    aktif     boolean NOT NULL DEFAULT true,
    CONSTRAINT mutasi_bank_isi CHECK (nilai <> 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mutasi_bank_sidik ON mutasi_bank (akun, sidik) WHERE aktif;
CREATE INDEX IF NOT EXISTS idx_mutasi_bank_tanggal ON mutasi_bank (tanggal) WHERE aktif;
CREATE INDEX IF NOT EXISTS idx_mutasi_bank_berkas ON mutasi_bank (berkas_id);
CREATE TABLE IF NOT EXISTS mutasi_pasangan (
    id         bigserial PRIMARY KEY,
    mutasi_id  bigint NOT NULL REFERENCES mutasi_bank (id),
    jenis      text NOT NULL,
    rujukan    text NOT NULL DEFAULT '',
    nilai      numeric(18,2) NOT NULL,
    cara       text NOT NULL,
    bukti      text NOT NULL,
    oleh_nama  text NOT NULL,
    pada       timestamptz NOT NULL,
    batal_nama text,
    batal_pada timestamptz,
    CONSTRAINT mutasi_pasangan_isi CHECK (jenis IN ('pelunasan', 'pembayaran', 'setoran', 'antarbank', 'bank', 'lain') AND cara IN ('otomatis', 'petugas') AND nilai > 0 AND btrim(bukti) <> ''
        AND (jenis IN ('bank', 'lain') OR btrim(rujukan) <> '') AND (batal_pada IS NULL) = (batal_nama IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mutasi_pasangan ON mutasi_pasangan (mutasi_id, jenis, rujukan) WHERE batal_pada IS NULL;
CREATE INDEX IF NOT EXISTS idx_mutasi_pasangan_rujukan ON mutasi_pasangan (jenis, rujukan) WHERE batal_pada IS NULL;
CREATE TABLE IF NOT EXISTS kas_konfirmasi (
    id          uuid PRIMARY KEY,
    akun        text NOT NULL,
    tanggal     date NOT NULL,
    saldo       numeric(18,2) NOT NULL,
    dana_khusus numeric(18,2) NOT NULL DEFAULT 0,
    sumber      text NOT NULL,
    berkas_id   bigint REFERENCES mutasi_berkas (id),
    catatan     text NOT NULL DEFAULT '',
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    batal_nama  text,
    batal_pada  timestamptz,
    CONSTRAINT kas_konfirmasi_isi CHECK (sumber IN ('rekening_koran', 'lihat_bank', 'hitung_fisik') AND dana_khusus >= 0 AND (sumber = 'rekening_koran') = (berkas_id IS NOT NULL) AND (batal_pada IS NULL) = (batal_nama IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_kas_konfirmasi ON kas_konfirmasi (akun, tanggal) WHERE batal_pada IS NULL;
CREATE TABLE IF NOT EXISTS kas_rencana (
    id          uuid PRIMARY KEY,
    masuk       boolean NOT NULL,
    jenis       text NOT NULL,
    keterangan  text NOT NULL,
    akun        text NOT NULL,
    nominal     numeric(18,2) NOT NULL,
    mulai       date NOT NULL,
    ulang       text NOT NULL,
    sampai      date,
    aktif       boolean NOT NULL DEFAULT true,
    dibuat_nama text NOT NULL,
    dibuat_pada timestamptz NOT NULL,
    diubah_nama text NOT NULL,
    diubah_pada timestamptz NOT NULL,
    CONSTRAINT kas_rencana_isi CHECK (jenis IN ('gaji', 'operasional', 'distribusi', 'sewa', 'pajak', 'cicilan', 'lain') AND btrim(keterangan) <> '' AND btrim(akun) <> '' AND nominal > 0 AND ulang IN ('sekali', 'mingguan', 'bulanan') AND (sampai IS NULL OR sampai >= mulai))
);
DO $kas$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON kas_saldo, kas_utang, kas_bayar, kas_ajuan, kas_kebiasaan, kas_ramal, kas_modal TO accapi_app;
    GRANT SELECT, INSERT, UPDATE ON kas_konfirmasi, kas_rencana, mutasi_berkas, mutasi_bank, mutasi_pasangan TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE mutasi_berkas_id_seq, mutasi_bank_id_seq, mutasi_pasangan_id_seq TO accapi_app;
    REVOKE DELETE, TRUNCATE ON kas_konfirmasi, kas_rencana, mutasi_berkas, mutasi_bank, mutasi_pasangan FROM accapi_app;
    REVOKE TRUNCATE ON kas_saldo, kas_utang, kas_bayar, kas_ajuan, kas_kebiasaan, kas_ramal, kas_modal FROM accapi_app;
  END IF;
END $kas$;
RESET lock_timeout;
