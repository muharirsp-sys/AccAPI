-- 0077: Pembelian barang dagangan (owner Q98-Q101, Q442-Q467). EXPAND saja, bisa diulang.
--   beli_pesanan   : pesanan ke principal, dicatat saat dikirim (PO Accurate baru dibuat saat barang datang).
--   beli_baris     : jumlah per tahap disimpan terpisah (Q457). Yang diterima dan ditagihkan dibaca dari gudang_datang dan gudang_lpb, tidak disalin.
--   beli_lpb       : LPB yang pesanannya ditentukan orang; tanpa baris di sini, atau aktif false, LPB dipasangkan sendiri menurut barangnya.
--   beli_aturan    : hari kebutuhan, stok pengaman, lama kirim, minimum, kelipatan, barang yang tidak dibeli lagi; barang menang atas pemasok, pemasok atas divisi.
--   beli_target    : target pembelian dari principal per divisi dan bulan (Q452).
--   beli_po        : salinan PO Accurate yang belum selesai.
--   gudang_lpb     : harga beli per satuan terkecil sebelum PPN. NULL = LPB itu dibaca sebelum kolom ini ada; jadwal gudang membacanya ulang.
--   kasus          : bagian baru 'pembelian' dan jenis baru 'selisih_beli' (Q465).
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS beli_pesanan (
    id           uuid PRIMARY KEY,
    nomor        text NOT NULL,
    divisi       text NOT NULL,
    pemasok      text NOT NULL,
    sumber       text NOT NULL,
    nomor_luar   text NOT NULL DEFAULT '',
    tanggal      date NOT NULL,
    janji        date,
    status       text NOT NULL DEFAULT 'dipesan',
    catatan      text NOT NULL DEFAULT '',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    konfirmasi_nama text,
    konfirmasi_pada timestamptz,
    tutup_alasan text,
    tutup_nama   text,
    tutup_pada   timestamptz,
    CONSTRAINT uq_beli_pesanan_nomor UNIQUE (nomor),
    CONSTRAINT beli_pesanan_isi CHECK (nomor ~ '^BL-[0-9]{4}-[0-9]{4,}$' AND btrim(divisi) <> '' AND btrim(pemasok) <> '' AND sumber IN ('portal', 'aplikasi', 'email', 'excel', 'wa', 'lain')
        AND status IN ('dipesan', 'dikonfirmasi', 'selesai', 'batal') AND (janji IS NULL OR janji >= tanggal)),
    CONSTRAINT beli_pesanan_tutup CHECK ((status IN ('selesai', 'batal')) = (tutup_pada IS NOT NULL) AND (tutup_pada IS NULL OR btrim(coalesce(tutup_nama, '')) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_beli_pesanan ON beli_pesanan (tanggal);
CREATE TABLE IF NOT EXISTS beli_baris (
    pesanan_id    uuid NOT NULL REFERENCES beli_pesanan (id),
    baris         integer NOT NULL,
    item_no       text,
    sementara_id  bigint,
    nama          text NOT NULL,
    saran         numeric(18,4),
    dipesan       numeric(18,4) NOT NULL,
    dikonfirmasi  numeric(18,4),
    dibatalkan    numeric(18,4) NOT NULL DEFAULT 0,
    ganti_item_no text,
    harga         numeric(18,4),
    alasan        text NOT NULL DEFAULT '',
    CONSTRAINT beli_baris_pkey PRIMARY KEY (pesanan_id, baris),
    CONSTRAINT beli_baris_isi CHECK ((item_no IS NOT NULL OR sementara_id IS NOT NULL) AND dipesan > 0 AND (dikonfirmasi IS NULL OR dikonfirmasi >= 0) AND dibatalkan >= 0 AND (harga IS NULL OR harga >= 0) AND (saran IS NULL OR saran >= 0))
);
CREATE INDEX IF NOT EXISTS idx_beli_baris_barang ON beli_baris (item_no);
CREATE TABLE IF NOT EXISTS beli_lpb (
    lpb_id     bigint PRIMARY KEY,
    pesanan_id uuid REFERENCES beli_pesanan (id),
    aktif      boolean NOT NULL DEFAULT true,
    oleh_nama  text NOT NULL,
    pada       timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS beli_aturan (
    jenis           text NOT NULL,
    kode            text NOT NULL,
    kebutuhan_hari  integer,
    pengaman_hari   integer,
    kirim_hari      integer,
    minimum         numeric(18,4),
    kelipatan       numeric(18,4),
    minimum_nilai   numeric(18,2),
    berhenti        boolean NOT NULL DEFAULT false,
    alasan          text NOT NULL DEFAULT '',
    banding_item_no text,
    banding_persen  integer,
    diubah_nama     text NOT NULL,
    diubah_pada     timestamptz NOT NULL,
    CONSTRAINT beli_aturan_pkey PRIMARY KEY (jenis, kode),
    CONSTRAINT beli_aturan_isi CHECK (jenis IN ('divisi', 'pemasok', 'barang') AND btrim(kode) <> '' AND (kebutuhan_hari IS NULL OR kebutuhan_hari BETWEEN 1 AND 365) AND (pengaman_hari IS NULL OR pengaman_hari BETWEEN 0 AND 180)
        AND (kirim_hari IS NULL OR kirim_hari BETWEEN 0 AND 180) AND (minimum IS NULL OR minimum > 0) AND (kelipatan IS NULL OR kelipatan > 0) AND (minimum_nilai IS NULL OR minimum_nilai > 0)
        AND (NOT berhenti OR btrim(alasan) <> '') AND (banding_persen IS NULL OR banding_persen BETWEEN 1 AND 300) AND (jenis = 'barang' OR (NOT berhenti AND minimum IS NULL AND kelipatan IS NULL AND banding_item_no IS NULL)))
);
CREATE TABLE IF NOT EXISTS beli_target (
    divisi      text NOT NULL,
    bulan       text NOT NULL,
    nilai       numeric(18,2) NOT NULL,
    diubah_nama text NOT NULL,
    diubah_pada timestamptz NOT NULL,
    CONSTRAINT beli_target_pkey PRIMARY KEY (divisi, bulan),
    CONSTRAINT beli_target_isi CHECK (btrim(divisi) <> '' AND bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND nilai >= 0)
);
CREATE TABLE IF NOT EXISTS beli_po (
    id          bigint PRIMARY KEY,
    nomor       text NOT NULL,
    tanggal     date NOT NULL,
    pemasok     text NOT NULL DEFAULT '',
    status      text NOT NULL,
    keterangan  text NOT NULL DEFAULT '',
    barang      jsonb NOT NULL,
    dibaca_pada timestamptz NOT NULL,
    CONSTRAINT beli_po_isi CHECK (jsonb_typeof(barang) = 'array')
);
ALTER TABLE gudang_lpb ADD COLUMN IF NOT EXISTS harga numeric(18,4);
ALTER TABLE kasus DROP CONSTRAINT IF EXISTS kasus_jenis, ADD CONSTRAINT kasus_jenis CHECK (jenis IN ('toko_rute', 'order_ditahan', 'faktur_antrean', 'order_tanpa_faktur', 'pelunasan_tidak_pasti', 'selisih_kasir', 'keluhan', 'selisih_beli'));
ALTER TABLE kasus DROP CONSTRAINT IF EXISTS kasus_divisi, ADD CONSTRAINT kasus_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance', 'distribusi', 'sales', 'pembelian'));
ALTER TABLE kasus_bantuan DROP CONSTRAINT IF EXISTS kasus_bantuan_divisi, ADD CONSTRAINT kasus_bantuan_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance', 'distribusi', 'sales', 'pembelian'));
ALTER TABLE kasus_petugas DROP CONSTRAINT IF EXISTS kasus_petugas_divisi, ADD CONSTRAINT kasus_petugas_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance', 'distribusi', 'sales', 'pembelian'));
DO $beli$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON beli_pesanan, beli_baris, beli_lpb, beli_aturan, beli_target TO accapi_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON beli_po TO accapi_app;
    REVOKE DELETE, TRUNCATE ON beli_pesanan, beli_baris, beli_lpb, beli_aturan, beli_target FROM accapi_app;
    REVOKE TRUNCATE ON beli_po FROM accapi_app;
  END IF;
END $beli$;
RESET lock_timeout;
