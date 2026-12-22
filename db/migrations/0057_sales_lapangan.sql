-- =====================================================================
-- Sales lapangan (owner 22 Des 2026; Q1043, Q1111-Q1114, Q1159-Q1161, Q1166, Q1169).
--
--   pengganti_kunjungan : SPV/SM/Admin menugaskan petugas pengganti (Sales lain) pada rute Sales yang berhalangan, berbatas tanggal.
--                         Pemilik pelanggan dan nota TIDAK berpindah. Dicabut = dicabut_pada terisi (tidak dihapus).
--   ao_control_daily.petugas_id / petugas_nama : akun yang benar-benar check-in; NULL = baris lama.
--   kalender_kerja      : ubahan kalender kerja Sales (dasar Senin-Sabtu, libur nasional). principle '' = semua tim. Baris terbaru per
--                         (tanggal, principle) yang berlaku; riwayat disimpan. Tidak mengubah hitungan insentif.
--   usulan_frekuensi    : usulan perubahan frekuensi kunjungan beserta bukti saat diputuskan SPV. JKS sendiri tetap diubah Admin.
--   peluang_jual        : peluang principal yang belum dibeli satu toko (kode dasar sama = toko yang sama). Satu peluang aktif per toko,
--                         principal, dan periode. Tidak memuat nominal atau faktur principal lain.
--
-- EXPAND saja, idempoten. Entri migrate-pg: "sales lapangan". Wajib jalan SEBELUM image baru. SESUDAH 0056.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS petugas_id text;
ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS petugas_nama text;
CREATE TABLE IF NOT EXISTS pengganti_kunjungan (
    id           text PRIMARY KEY,
    sales_code   text NOT NULL,
    petugas_id   text NOT NULL,
    petugas_kode text NOT NULL,
    petugas_nama text NOT NULL,
    dari         date NOT NULL,
    sampai       date NOT NULL,
    alasan       text NOT NULL,
    dibuat_oleh  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL DEFAULT now(),
    dicabut_oleh text,
    dicabut_pada timestamptz,
    CONSTRAINT pengganti_kunjungan_masa CHECK (sampai >= dari AND sampai - dari <= 30),
    CONSTRAINT pengganti_kunjungan_orang CHECK (petugas_kode <> sales_code),
    CONSTRAINT pengganti_kunjungan_alasan CHECK (alasan IN ('sakit', 'cuti', 'izin', 'kosong'))
);
CREATE INDEX IF NOT EXISTS idx_pengganti_petugas ON pengganti_kunjungan (petugas_id, sampai) WHERE dicabut_pada IS NULL;
CREATE INDEX IF NOT EXISTS idx_pengganti_sales ON pengganti_kunjungan (sales_code, sampai);
CREATE TABLE IF NOT EXISTS kalender_kerja (
    id          bigserial PRIMARY KEY,
    tanggal     date NOT NULL,
    principle   text NOT NULL DEFAULT '',
    kerja       boolean NOT NULL,
    keterangan  text NOT NULL,
    dibuat_oleh text NOT NULL,
    dibuat_pada timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT kalender_kerja_ket CHECK (char_length(btrim(keterangan)) >= 3)
);
CREATE INDEX IF NOT EXISTS idx_kalender_kerja ON kalender_kerja (tanggal, principle, id DESC);
CREATE TABLE IF NOT EXISTS usulan_frekuensi (
    id           text PRIMARY KEY,
    sales_code   text NOT NULL,
    cust_code    text NOT NULL,
    cust_name    text NOT NULL,
    principle    text NOT NULL,
    periode      text NOT NULL,
    sekarang     integer NOT NULL,
    usulan       integer NOT NULL,
    bukti        jsonb NOT NULL,
    putusan      text NOT NULL,
    catatan      text,
    diputus_oleh text NOT NULL,
    diputus_pada timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT usulan_frekuensi_putusan CHECK (putusan IN ('disetujui', 'ditolak')),
    CONSTRAINT usulan_frekuensi_unik UNIQUE (sales_code, cust_code, principle, periode)
);
CREATE TABLE IF NOT EXISTS peluang_jual (
    id            text PRIMARY KEY,
    periode       text NOT NULL,
    kode_toko     text NOT NULL,
    cust_name     text NOT NULL,
    principle     text NOT NULL,
    customer_no   text NOT NULL,
    sales_code    text,
    skor          integer NOT NULL,
    faktor        jsonb NOT NULL,
    barang        jsonb NOT NULL,
    status        text NOT NULL DEFAULT 'menunggu_bd',
    catatan       text,
    diubah_oleh   text,
    dibuat_pada   timestamptz NOT NULL DEFAULT now(),
    diubah_pada   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT peluang_jual_skor CHECK (skor BETWEEN 0 AND 100),
    CONSTRAINT peluang_jual_status CHECK (status IN ('menunggu_bd', 'diteruskan', 'ditawarkan', 'berhasil', 'ditolak', 'dibuang')),
    CONSTRAINT peluang_jual_pemilik CHECK (status IN ('menunggu_bd', 'dibuang') OR sales_code IS NOT NULL),
    CONSTRAINT peluang_jual_unik UNIQUE (periode, kode_toko, principle)
);
CREATE INDEX IF NOT EXISTS idx_peluang_sales ON peluang_jual (sales_code, status);
DO $sl$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE DELETE, TRUNCATE ON pengganti_kunjungan, kalender_kerja, usulan_frekuensi, peluang_jual FROM accapi_app;
    REVOKE UPDATE ON kalender_kerja FROM accapi_app;
    GRANT SELECT, INSERT, UPDATE ON pengganti_kunjungan, usulan_frekuensi, peluang_jual TO accapi_app;
    GRANT SELECT, INSERT ON kalender_kerja TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE kalender_kerja_id_seq TO accapi_app;
  END IF;
END $sl$;
RESET lock_timeout;
