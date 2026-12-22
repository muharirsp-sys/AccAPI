-- =====================================================================
-- Kunjungan Sales: stok sebelum hasil, kondisi toko, cek outlet, permintaan retur (owner 22 Des 2026; Q1048, Q1076, Q1115-Q1121, Q1154, Q983).
--
--   ao_control_daily.stok_dicatat_pada : langkah Stok selesai; NULL = belum / baris lama (halaman order lama tetap meminta stok).
--   ao_control_daily.stok_lewat        : alasan jalur singkat (toko tutup, menolak, khusus tagih).
--   ao_control_daily.kondisi_toko      : kondisi toko menurut Sales; tidak pernah menonaktifkan pelanggan.
--   ao_control_daily.tujuan            : NULL = penawaran biasa; cek_outlet = kunjungan outlet NKA (bukan "tidak order").
--   stok_toko_kunjungan                : + harga_satuan (harga daftar pelanggan) dan saran saat disimpan. Satu barang satu baris, satuan terkecil.
--   cek_outlet_kunjungan               : hasil cek outlet NKA, satu baris per kunjungan.
--   retur_kunjungan                    : permintaan retur per barang + putusan Admin. Tidak menulis Accurate.
--
-- EXPAND saja, idempoten. Entri migrate-pg: "kunjungan stok dan retur". Wajib jalan SEBELUM image baru. SESUDAH 0055.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS stok_dicatat_pada timestamptz;
ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS stok_lewat text;
ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS kondisi_toko text;
ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS kondisi_catatan text;
ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS tujuan text;
ALTER TABLE stok_toko_kunjungan ADD COLUMN IF NOT EXISTS harga_satuan numeric(18,4);
ALTER TABLE stok_toko_kunjungan ADD COLUMN IF NOT EXISTS saran numeric(14,2);
CREATE TABLE IF NOT EXISTS cek_outlet_kunjungan (
    id          text PRIMARY KEY,
    sales_code  text NOT NULL,
    cust_code   text NOT NULL,
    principle   text NOT NULL,
    tanggal     text NOT NULL,
    isi         jsonb NOT NULL,
    dibuat_oleh text NOT NULL,
    diperbarui_pada timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT cek_outlet_kunjungan_isi CHECK (jsonb_typeof(isi) = 'array')
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cek_outlet_unik ON cek_outlet_kunjungan (sales_code, cust_code, principle, tanggal);
CREATE TABLE IF NOT EXISTS retur_kunjungan (
    id               text PRIMARY KEY,
    sales_code       text NOT NULL,
    cust_code        text NOT NULL,
    cust_name        text NOT NULL,
    principle        text NOT NULL,
    tanggal          text NOT NULL,
    kode_barang      text NOT NULL,
    nama_barang      text NOT NULL,
    satuan           text NOT NULL,
    jumlah           numeric(14,2) NOT NULL,
    kondisi          text NOT NULL,
    keterangan       text,
    batch            text,
    kedaluwarsa      date,
    foto_url         text NOT NULL,
    kandidat_faktur  text[] NOT NULL DEFAULT '{}',
    status           text NOT NULL DEFAULT 'diajukan',
    jumlah_disetujui numeric(14,2),
    catatan_putusan  text,
    diputus_oleh     text,
    diputus_pada     timestamptz,
    dibuat_oleh      text NOT NULL,
    dibuat_pada      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT retur_kunjungan_jumlah CHECK (jumlah > 0),
    CONSTRAINT retur_kunjungan_kondisi CHECK (kondisi IN ('rusak', 'kedaluwarsa', 'hampir_kedaluwarsa', 'salah_kirim', 'tidak_laku', 'lainnya')),
    CONSTRAINT retur_kunjungan_putusan CHECK (
        (status = 'diajukan' AND jumlah_disetujui IS NULL AND diputus_oleh IS NULL)
        OR (status = 'dibatalkan' AND jumlah_disetujui IS NULL)
        OR (status = 'disetujui' AND jumlah_disetujui = jumlah AND diputus_oleh IS NOT NULL)
        OR (status = 'sebagian' AND jumlah_disetujui > 0 AND jumlah_disetujui < jumlah AND diputus_oleh IS NOT NULL)
        OR (status = 'ditolak' AND jumlah_disetujui = 0 AND diputus_oleh IS NOT NULL AND char_length(btrim(coalesce(catatan_putusan, ''))) >= 5))
);
CREATE INDEX IF NOT EXISTS idx_retur_kunjungan_status ON retur_kunjungan (status, dibuat_pada);
CREATE INDEX IF NOT EXISTS idx_retur_kunjungan_toko ON retur_kunjungan (sales_code, cust_code, principle, tanggal);
DO $ks$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'ao_control_daily'::regclass AND conname = 'ao_control_daily_kunjungan') THEN
    ALTER TABLE ao_control_daily ADD CONSTRAINT ao_control_daily_kunjungan CHECK (
        (stok_lewat IS NULL OR stok_lewat IN ('toko_tutup', 'menolak', 'khusus_tagih', 'cek_outlet'))
        AND (tujuan IS NULL OR tujuan = 'cek_outlet')
        AND (kondisi_toko IS NULL OR kondisi_toko IN ('tutup_sementara', 'libur_rutin', 'pemilik_tidak_ada', 'pindah', 'ganti_pemilik', 'tutup_permanen',
            'alamat_tidak_ditemukan', 'menolak_kunjungan', 'kendala_akses')));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE DELETE, TRUNCATE ON cek_outlet_kunjungan, retur_kunjungan FROM accapi_app;
    GRANT SELECT, INSERT, UPDATE ON cek_outlet_kunjungan, retur_kunjungan TO accapi_app;
  END IF;
END $ks$;
RESET lock_timeout;
