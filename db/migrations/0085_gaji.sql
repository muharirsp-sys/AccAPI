-- 0085: Gaji dan hak insentif (owner Q372-Q378, Q380-Q384, Q395-Q405). Di skema `hr` bersama data karyawan, jadi tidak terbaca akun baca-saja di server.
-- EXPAND dan idempoten: hanya tabel baru. Tidak ada pajak, iuran, atau tarif lembur bawaan; semuanya komponen yang diisi HRD. Kembaran: scripts/migrate-pg.mjs, db/schema.ts.

SET lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS hr;

-- Nama komponen di slip. Cara hitungnya di gaji_aturan, nilainya di gaji_nilai; keduanya bertanggal dan harus disahkan.
CREATE TABLE IF NOT EXISTS hr.gaji_komponen (
    id        uuid PRIMARY KEY,
    nama      text NOT NULL,
    golongan  text NOT NULL,
    posisi    integer NOT NULL DEFAULT 0,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT gaji_komponen_isi CHECK (btrim(nama) <> '' AND golongan IN ('hasil', 'potong', 'beban') AND posisi BETWEEN 0 AND 1000)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_gaji_komponen_nama ON hr.gaji_komponen (upper(nama));

CREATE TABLE IF NOT EXISTS hr.gaji_aturan (
    id           uuid PRIMARY KEY,
    urut         bigserial NOT NULL,
    komponen_id  uuid NOT NULL REFERENCES hr.gaji_komponen (id),
    cara         text NOT NULL,
    aturan       jsonb NOT NULL DEFAULT '{}',
    mulai        date NOT NULL,
    alasan       text NOT NULL,
    status       text NOT NULL DEFAULT 'usul',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    putus_id     text,
    putus_nama   text,
    putus_pada   timestamptz,
    putus_alasan text NOT NULL DEFAULT '',
    CONSTRAINT gaji_aturan_isi CHECK (cara IN ('tetap', 'hari', 'telat', 'lembur', 'persen', 'isian', 'angsuran', 'insentif') AND btrim(alasan) <> '' AND status IN ('usul', 'sah', 'tolak', 'batal') AND (status = 'usul') = (putus_pada IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_gaji_aturan_usul ON hr.gaji_aturan (komponen_id) WHERE status = 'usul';
CREATE INDEX IF NOT EXISTS idx_hr_gaji_aturan ON hr.gaji_aturan (komponen_id, mulai);

-- nilai kosong = nilai khusus di lingkup itu berhenti, jadi kembali memakai nilai yang lebih umum. pokok = jumlah seluruh angsuran.
-- pinjaman = id nilai pertama pinjaman itu; tetap sama saat cicilannya diganti, supaya yang sudah terpotong tidak terulang dari nol.
CREATE TABLE IF NOT EXISTS hr.gaji_nilai (
    id           uuid PRIMARY KEY,
    urut         bigserial NOT NULL,
    komponen_id  uuid NOT NULL REFERENCES hr.gaji_komponen (id),
    lingkup      text NOT NULL,
    lingkup_id   uuid,
    nilai        numeric(18, 4),
    pokok        numeric(18, 0),
    pinjaman     uuid,
    mulai        date NOT NULL,
    selesai      date,
    alasan       text NOT NULL,
    status       text NOT NULL DEFAULT 'usul',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    putus_id     text,
    putus_nama   text,
    putus_pada   timestamptz,
    putus_alasan text NOT NULL DEFAULT '',
    CONSTRAINT gaji_nilai_isi CHECK (lingkup IN ('semua', 'bagian', 'jabatan', 'orang') AND (lingkup = 'semua') = (lingkup_id IS NULL) AND (nilai IS NULL OR nilai >= 0) AND (pokok IS NULL OR (pokok > 0 AND lingkup = 'orang')) AND (selesai IS NULL OR selesai >= mulai) AND btrim(alasan) <> '' AND status IN ('usul', 'sah', 'tolak', 'batal') AND (status = 'usul') = (putus_pada IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_hr_gaji_nilai ON hr.gaji_nilai (status, komponen_id, mulai);

-- Rentang absensi, lembur, dan insentif boleh berbeda dalam satu gajian (Q374). sama_* = hasilnya dinyatakan sama dengan hitungan perusahaan (Q372).
CREATE TABLE IF NOT EXISTS hr.gaji_periode (
    id            uuid PRIMARY KEY,
    bulan         text NOT NULL UNIQUE,
    absen_dari    date NOT NULL,
    absen_sampai  date NOT NULL,
    lembur_dari   date NOT NULL,
    lembur_sampai date NOT NULL,
    bayar         date NOT NULL,
    catatan       text NOT NULL DEFAULT '',
    oleh_nama     text NOT NULL,
    pada          timestamptz NOT NULL,
    diubah_pada   timestamptz NOT NULL,
    sama_id       text,
    sama_nama     text,
    sama_pada     timestamptz,
    sama_alasan   text NOT NULL DEFAULT '',
    CONSTRAINT gaji_periode_isi CHECK (bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND absen_sampai BETWEEN absen_dari AND absen_dari + 61 AND lembur_sampai BETWEEN lembur_dari AND lembur_dari + 61 AND (sama_id IS NULL) = (sama_pada IS NULL))
);

-- Hasil hitungan satu orang. Sejak disahkan isinya tidak berubah lagi; koreksinya di periode berikutnya (Q377).
CREATE TABLE IF NOT EXISTS hr.gaji_orang (
    periode_id    uuid NOT NULL REFERENCES hr.gaji_periode (id),
    karyawan_id   uuid NOT NULL REFERENCES hr.karyawan (id),
    nomor         text NOT NULL,
    nama          text NOT NULL,
    jabatan       text NOT NULL DEFAULT '',
    bagian        text NOT NULL DEFAULT '',
    rekening      text NOT NULL DEFAULT '',
    baris         jsonb NOT NULL,
    kurang        jsonb NOT NULL DEFAULT '[]',
    masalah       jsonb NOT NULL DEFAULT '[]',
    hasil         numeric(18, 0) NOT NULL,
    potong        numeric(18, 0) NOT NULL,
    beban         numeric(18, 0) NOT NULL,
    bersih        numeric(18, 0) NOT NULL,
    sidik         text NOT NULL,
    status        text NOT NULL DEFAULT 'draf',
    tahan         text NOT NULL DEFAULT '',
    penjelasan    text NOT NULL DEFAULT '',
    hitung_id     text NOT NULL,
    hitung_nama   text NOT NULL,
    hitung_pada   timestamptz NOT NULL,
    periksa_id    text,
    periksa_nama  text,
    periksa_pada  timestamptz,
    sah_id        text,
    sah_nama      text,
    sah_pada      timestamptz,
    sah_alasan    text NOT NULL DEFAULT '',
    dibayar_pada  date,
    rujukan       text NOT NULL DEFAULT '',
    bayar_catatan text NOT NULL DEFAULT '',
    bayar_nama    text,
    diubah_pada   timestamptz NOT NULL,
    PRIMARY KEY (periode_id, karyawan_id),
    CONSTRAINT gaji_orang_isi CHECK (status IN ('draf', 'diperiksa', 'disetujui', 'siap', 'proses', 'bank', 'gagal', 'terbayar') AND bersih = hasil - potong AND (status = 'draf' OR periksa_pada IS NOT NULL) AND (status IN ('draf', 'diperiksa') OR (sah_pada IS NOT NULL AND bersih >= 0)) AND (status <> 'terbayar' OR (dibayar_pada IS NOT NULL AND btrim(rujukan) <> '')))
);
CREATE INDEX IF NOT EXISTS idx_hr_gaji_orang ON hr.gaji_orang (karyawan_id, status);

-- Yang diisi tiap bulan, dan koreksi atas periode yang sudah terkunci. hak = insentif yang selisihnya diselesaikan koreksi ini, hak_bruto = hitungan terbarunya saat itu (Q403).
CREATE TABLE IF NOT EXISTS hr.gaji_isian (
    id           uuid PRIMARY KEY,
    periode_id   uuid NOT NULL REFERENCES hr.gaji_periode (id),
    karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
    komponen_id  uuid REFERENCES hr.gaji_komponen (id),
    nama         text NOT NULL,
    nilai        numeric(18, 0) NOT NULL,
    asal_id      uuid REFERENCES hr.gaji_periode (id),
    hak          text,
    hak_bruto    numeric(18, 0),
    alasan       text NOT NULL DEFAULT '',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    batal_alasan text NOT NULL DEFAULT '',
    CONSTRAINT gaji_isian_isi CHECK (btrim(nama) <> '' AND asal_id IS DISTINCT FROM periode_id AND (hak IS NULL) = (hak_bruto IS NULL) AND ((komponen_id IS NOT NULL AND nilai >= 0) OR (komponen_id IS NULL AND (nilai <> 0 OR hak IS NOT NULL) AND btrim(alasan) <> '')))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_gaji_isian ON hr.gaji_isian (periode_id, karyawan_id, komponen_id) WHERE komponen_id IS NOT NULL AND batal_alasan = '';
CREATE INDEX IF NOT EXISTS idx_hr_gaji_isian ON hr.gaji_isian (periode_id, karyawan_id);

-- Hitungan perusahaan dari Excel, untuk dibandingkan.
CREATE TABLE IF NOT EXISTS hr.gaji_banding (
    periode_id  uuid NOT NULL REFERENCES hr.gaji_periode (id),
    karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
    isi         jsonb NOT NULL,
    total       numeric(18, 0) NOT NULL,
    berkas      text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    PRIMARY KEY (periode_id, karyawan_id)
);

CREATE TABLE IF NOT EXISTS hr.gaji_tanya (
    id          uuid PRIMARY KEY,
    periode_id  uuid NOT NULL,
    karyawan_id uuid NOT NULL,
    tanya       text NOT NULL,
    pada        timestamptz NOT NULL,
    jawab       text,
    jawab_nama  text,
    jawab_pada  timestamptz,
    FOREIGN KEY (periode_id, karyawan_id) REFERENCES hr.gaji_orang (periode_id, karyawan_id),
    CONSTRAINT gaji_tanya_isi CHECK (btrim(tanya) <> '' AND (jawab IS NULL) = (jawab_pada IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_hr_gaji_tanya ON hr.gaji_tanya (periode_id, karyawan_id);

-- Terpisah dari hr.jejak: rinciannya memuat nominal, dan siapa yang membuka atau mengunduh ikut tercatat (Q383).
CREATE TABLE IF NOT EXISTS hr.gaji_jejak (
    id          bigserial PRIMARY KEY,
    periode_id  uuid REFERENCES hr.gaji_periode (id),
    karyawan_id uuid REFERENCES hr.karyawan (id),
    jenis       text NOT NULL,
    keterangan  text NOT NULL,
    isi         jsonb,
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hr_gaji_jejak ON hr.gaji_jejak (periode_id, karyawan_id, id);

-- Hak insentif yang dibayar lewat gaji. Tanpa baris yang aktif, haknya tetap di jalur Insentif Sales (Q378, Q404).
CREATE TABLE IF NOT EXISTS hr.insentif_hak (
    id           uuid PRIMARY KEY,
    sales_code   text NOT NULL,
    sales_name   text NOT NULL,
    principle    text NOT NULL,
    branch       text NOT NULL,
    tahun        integer NOT NULL,
    bulan        integer NOT NULL,
    karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
    periode_id   uuid NOT NULL REFERENCES hr.gaji_periode (id),
    bruto        numeric(18, 0) NOT NULL,
    pph          numeric(18, 0) NOT NULL,
    cara         text NOT NULL,
    alasan       text NOT NULL DEFAULT '',
    status       text NOT NULL DEFAULT 'gaji',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    lepas_alasan text NOT NULL DEFAULT '',
    CONSTRAINT insentif_hak_isi CHECK (btrim(sales_code) <> '' AND bulan BETWEEN 1 AND 12 AND tahun BETWEEN 2020 AND 2100 AND bruto > 0 AND pph >= 0 AND pph <= bruto AND cara IN ('transaksi', 'hari', 'target', 'sendiri', 'penuh') AND status IN ('gaji', 'dibayar', 'lepas') AND (status <> 'lepas' OR btrim(lepas_alasan) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_insentif_hak ON hr.insentif_hak (sales_code, principle, tahun, bulan, karyawan_id) WHERE status <> 'lepas';
CREATE INDEX IF NOT EXISTS idx_hr_insentif_hak_periode ON hr.insentif_hak (periode_id, karyawan_id);

DO $gaji$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT USAGE ON SCHEMA hr TO accapi_app;
    GRANT SELECT, INSERT ON hr.gaji_komponen, hr.gaji_aturan, hr.gaji_nilai, hr.gaji_periode, hr.gaji_orang, hr.gaji_isian, hr.gaji_banding, hr.gaji_tanya, hr.gaji_jejak, hr.insentif_hak TO accapi_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA hr TO accapi_app;
    GRANT UPDATE ON hr.gaji_komponen, hr.gaji_aturan, hr.gaji_nilai, hr.gaji_periode, hr.gaji_orang, hr.gaji_isian, hr.gaji_banding, hr.gaji_tanya, hr.insentif_hak TO accapi_app;
    REVOKE DELETE, TRUNCATE ON hr.gaji_komponen, hr.gaji_aturan, hr.gaji_nilai, hr.gaji_periode, hr.gaji_orang, hr.gaji_isian, hr.gaji_banding, hr.gaji_tanya, hr.gaji_jejak, hr.insentif_hak FROM accapi_app;
    REVOKE UPDATE ON hr.gaji_jejak FROM accapi_app;
  END IF;
END $gaji$;
RESET lock_timeout;
