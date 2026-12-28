-- 0082: Manajemen dan laba (owner Q267-Q284, Q295-Q303, Q315-Q337). EXPAND saja, bisa diulang.
--   Salinan Accurate (boleh diganti isinya): laba_faktur = harga pokok tiap faktur dan retur dari jurnalnya; laba_jurnal dan laba_baris = jurnal lain yang memuat biaya; laba_hari = tanggal yang sudah dibaca; laba_akun = daftar akun; laba_cocok = saldo Accurate dibanding jumlah di sini.
--   Hitungan (boleh dihitung ulang): laba_barang = harga pokok faktur dibagi ke barangnya tiap hari; laba_angka = laba kotor per bulan dan tingkat; ramal_jual = perkiraan penjualan tiap hari.
--   Berkas owner: jual_lama = penjualan harian sebelum rincian Accurate lengkap, dimuat dari luar aplikasi.
--   Catatan orang (tidak pernah dihapus): ramal_koreksi, anggaran, anggaran_ajuan, keputusan.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS laba_akun (
    no          text PRIMARY KEY,
    nama        text NOT NULL,
    jenis       text NOT NULL,
    dibaca_pada timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS laba_faktur (
    nomor       text PRIMARY KEY,
    jenis       text NOT NULL,
    tanggal     date NOT NULL,
    divisi      text NOT NULL,
    salesman_id bigint NOT NULL DEFAULT 0,
    customer_no text NOT NULL,
    jurnal      numeric(18,2) NOT NULL,
    total       numeric(18,2) NOT NULL,
    bruto       numeric(18,2) NOT NULL,
    dpp         numeric(18,2) NOT NULL,
    pokok       numeric(18,2) NOT NULL,
    dibaca_pada timestamptz NOT NULL,
    CONSTRAINT laba_faktur_jenis CHECK (jenis IN ('jual', 'retur'))
);
CREATE INDEX IF NOT EXISTS idx_laba_faktur_tanggal ON laba_faktur (tanggal);
CREATE TABLE IF NOT EXISTS laba_jurnal (
    id          bigint PRIMARY KEY,
    tanggal     date NOT NULL,
    total       numeric(18,2) NOT NULL,
    dibaca_pada timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_laba_jurnal_tanggal ON laba_jurnal (tanggal);
CREATE TABLE IF NOT EXISTS laba_baris (
    jurnal_id   bigint NOT NULL REFERENCES laba_jurnal (id) ON DELETE CASCADE,
    urut        integer NOT NULL,
    tanggal     date NOT NULL,
    nomor       text NOT NULL,
    divisi      text NOT NULL,
    akun        text NOT NULL,
    nilai       numeric(18,2) NOT NULL,
    ket         text NOT NULL DEFAULT '',
    CONSTRAINT laba_baris_pkey PRIMARY KEY (jurnal_id, urut)
);
CREATE INDEX IF NOT EXISTS idx_laba_baris_tanggal ON laba_baris (tanggal, akun);
CREATE TABLE IF NOT EXISTS laba_hari (
    tanggal     date PRIMARY KEY,
    faktur      integer NOT NULL,
    retur       integer NOT NULL,
    lain        integer NOT NULL,
    belum       integer NOT NULL,
    kurang      integer NOT NULL DEFAULT 0,
    dibaca_pada timestamptz NOT NULL,
    barang_pada timestamptz
);
CREATE TABLE IF NOT EXISTS laba_barang (
    tanggal     date NOT NULL,
    divisi      text NOT NULL,
    item_no     text NOT NULL,
    qty         numeric(18,4) NOT NULL,
    bruto       numeric(18,4) NOT NULL,
    dpp         numeric(18,4) NOT NULL,
    pokok       numeric(18,4) NOT NULL,
    retur       numeric(18,4) NOT NULL,
    retur_pokok numeric(18,4) NOT NULL,
    CONSTRAINT laba_barang_pkey PRIMARY KEY (tanggal, divisi, item_no)
);
CREATE TABLE IF NOT EXISTS laba_cocok (
    tanggal     date NOT NULL,
    akun        text NOT NULL,
    accurate    numeric(18,2) NOT NULL,
    kita        numeric(18,2) NOT NULL,
    CONSTRAINT laba_cocok_pkey PRIMARY KEY (tanggal, akun)
);
CREATE TABLE IF NOT EXISTS laba_angka (
    periode       text NOT NULL,
    tingkat       text NOT NULL,
    kunci         text NOT NULL,
    nama          text NOT NULL,
    bruto         numeric(18,2) NOT NULL,
    dpp           numeric(18,2) NOT NULL,
    pokok         numeric(18,2) NOT NULL,
    retur         numeric(18,2) NOT NULL,
    retur_pokok   numeric(18,2) NOT NULL,
    qty           numeric(18,4) NOT NULL,
    faktur        integer NOT NULL,
    dari          date NOT NULL,
    sampai        date NOT NULL,
    dihitung_pada timestamptz NOT NULL,
    CONSTRAINT laba_angka_pkey PRIMARY KEY (periode, tingkat, kunci)
);
CREATE TABLE IF NOT EXISTS jual_lama (
    tanggal     date NOT NULL,
    divisi      text NOT NULL,
    nilai       numeric(18,2) NOT NULL,
    CONSTRAINT jual_lama_pkey PRIMARY KEY (tanggal, divisi)
);
CREATE TABLE IF NOT EXISTS ramal_jual (
    bulan         text NOT NULL,
    divisi        text NOT NULL,
    dasar         date NOT NULL,
    nilai         numeric(18,2) NOT NULL,
    rendah        numeric(18,2) NOT NULL,
    tinggi        numeric(18,2) NOT NULL,
    sederhana     numeric(18,2) NOT NULL,
    target        numeric(18,2),
    berjalan      numeric(18,2) NOT NULL,
    hari          integer NOT NULL,
    sisa          integer NOT NULL,
    dihitung_pada timestamptz NOT NULL,
    CONSTRAINT ramal_jual_pkey PRIMARY KEY (bulan, divisi, dasar)
);
CREATE TABLE IF NOT EXISTS ramal_koreksi (
    id          uuid PRIMARY KEY,
    bulan       text NOT NULL,
    divisi      text NOT NULL,
    semula      numeric(18,2) NOT NULL,
    nilai       numeric(18,2) NOT NULL,
    alasan      text NOT NULL,
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    CONSTRAINT ramal_koreksi_isi CHECK (nilai >= 0 AND btrim(alasan) <> '')
);
CREATE INDEX IF NOT EXISTS idx_ramal_koreksi ON ramal_koreksi (bulan, divisi, pada);
CREATE TABLE IF NOT EXISTS anggaran (
    id           uuid PRIMARY KEY,
    tahun        integer NOT NULL,
    divisi       text NOT NULL DEFAULT '',
    akun         text NOT NULL,
    nama         text NOT NULL,
    jenis        text NOT NULL,
    awal         jsonb NOT NULL,
    dasar        text NOT NULL,
    investasi    jsonb,
    status       text NOT NULL DEFAULT 'usulan',
    usul_id      text NOT NULL,
    usul_nama    text NOT NULL,
    usul_pada    timestamptz NOT NULL,
    putus_nama   text,
    putus_pada   timestamptz,
    putus_alasan text NOT NULL DEFAULT '',
    CONSTRAINT anggaran_isi CHECK (jenis IN ('biaya', 'investasi') AND status IN ('usulan', 'berlaku', 'ditolak') AND jsonb_typeof(awal) = 'array' AND jsonb_array_length(awal) = 12 AND btrim(akun) <> '' AND btrim(nama) <> '' AND btrim(dasar) <> '' AND tahun BETWEEN 2026 AND 2100),
    CONSTRAINT anggaran_putus CHECK (status = 'usulan' OR (putus_nama IS NOT NULL AND putus_pada IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_anggaran_pos ON anggaran (tahun, divisi, akun, nama) WHERE status <> 'ditolak';
CREATE TABLE IF NOT EXISTS anggaran_ajuan (
    id           uuid PRIMARY KEY,
    anggaran_id  uuid NOT NULL REFERENCES anggaran (id),
    jenis        text NOT NULL,
    bulan        integer NOT NULL,
    nilai        numeric(18,2) NOT NULL,
    ke_id        uuid REFERENCES anggaran (id),
    ke_bulan     integer,
    keperluan    text NOT NULL,
    dampak       text NOT NULL DEFAULT '',
    lebih        numeric(18,2) NOT NULL DEFAULT 0,
    status       text NOT NULL DEFAULT 'diajukan',
    jurnal       text NOT NULL DEFAULT '',
    usul_id      text NOT NULL,
    usul_nama    text NOT NULL,
    usul_pada    timestamptz NOT NULL,
    putus_nama   text,
    putus_pada   timestamptz,
    putus_alasan text NOT NULL DEFAULT '',
    CONSTRAINT anggaran_ajuan_isi CHECK (jenis IN ('pakai', 'revisi', 'pindah') AND bulan BETWEEN 1 AND 12 AND nilai <> 0 AND (nilai > 0 OR jenis = 'revisi') AND btrim(keperluan) <> '' AND status IN ('diajukan', 'disetujui', 'ditolak', 'selesai', 'batal')),
    CONSTRAINT anggaran_ajuan_pindah CHECK ((jenis = 'pindah') = (ke_id IS NOT NULL AND ke_bulan BETWEEN 1 AND 12)),
    CONSTRAINT anggaran_ajuan_lebih CHECK (lebih = 0 OR (jenis = 'pakai' AND btrim(dampak) <> '')),
    CONSTRAINT anggaran_ajuan_putus CHECK (status = 'diajukan' OR (putus_nama IS NOT NULL AND putus_pada IS NOT NULL)),
    CONSTRAINT anggaran_ajuan_selesai CHECK ((status = 'selesai') = (jurnal <> ''))
);
CREATE INDEX IF NOT EXISTS idx_anggaran_ajuan ON anggaran_ajuan (anggaran_id, status);
CREATE TABLE IF NOT EXISTS keputusan (
    id           uuid PRIMARY KEY,
    masalah      text NOT NULL,
    divisi       text NOT NULL DEFAULT '',
    ukuran       text NOT NULL,
    saat         jsonb NOT NULL,
    saran        text NOT NULL DEFAULT '',
    putusan      text NOT NULL,
    alasan       text NOT NULL,
    pic          text NOT NULL,
    target       numeric(18,4),
    evaluasi     date NOT NULL,
    status       text NOT NULL DEFAULT 'berjalan',
    hasil        jsonb,
    catatan      text NOT NULL DEFAULT '',
    dibuat_id    text NOT NULL,
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    tutup_nama   text,
    tutup_pada   timestamptz,
    CONSTRAINT keputusan_isi CHECK (btrim(masalah) <> '' AND btrim(putusan) <> '' AND btrim(alasan) <> '' AND btrim(pic) <> '' AND status IN ('berjalan', 'berhasil', 'sebagian', 'gagal', 'batal')),
    CONSTRAINT keputusan_tutup CHECK (status = 'berjalan' OR (tutup_nama IS NOT NULL AND tutup_pada IS NOT NULL AND btrim(catatan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_keputusan_status ON keputusan (status, evaluasi);
DO $laba$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON laba_akun, laba_faktur, laba_jurnal, laba_baris, laba_hari, laba_barang, laba_cocok, laba_angka, ramal_jual TO accapi_app;
    GRANT SELECT ON jual_lama TO accapi_app;
    GRANT SELECT, INSERT ON ramal_koreksi TO accapi_app;
    GRANT SELECT, INSERT, UPDATE ON anggaran, anggaran_ajuan, keputusan TO accapi_app;
    REVOKE DELETE, TRUNCATE ON ramal_koreksi, anggaran, anggaran_ajuan, keputusan FROM accapi_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON jual_lama FROM accapi_app;
    REVOKE TRUNCATE ON laba_akun, laba_faktur, laba_jurnal, laba_baris, laba_hari, laba_barang, laba_cocok, laba_angka, ramal_jual FROM accapi_app;
  END IF;
END $laba$;
RESET lock_timeout;
