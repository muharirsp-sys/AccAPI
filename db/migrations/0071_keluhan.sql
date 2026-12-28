-- =====================================================================
-- Keluhan pelanggan (owner Q1080, Q777).
--
--   keluhan        : satu baris per keluhan toko: isi, transaksi yang dipastikan, keputusan, pelaksanaan, dan jawaban toko.
--   keluhan_event  : riwayat, hanya bertambah.
--   kasus          : jenis baru 'keluhan' dan dua bagian baru (distribusi, sales). Penanggung jawab dan batas waktunya memakai tabel kasus.
--
-- EXPAND saja, idempoten. Entri migrate-pg: "keluhan". Wajib jalan SEBELUM image baru. SESUDAH 0070.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS keluhan (
    id                uuid PRIMARY KEY,
    nomor             text NOT NULL,
    jenis             text NOT NULL,
    status            text NOT NULL DEFAULT 'diterima',
    customer_no       text NOT NULL,
    kode_toko         text NOT NULL,
    toko              text NOT NULL,
    divisi            text NOT NULL,
    uraian            text NOT NULL,
    sumber            text NOT NULL,
    foto_url          text,
    sales_code        text,
    nota_usulan       text NOT NULL DEFAULT '',
    pelapor_id        text NOT NULL,
    pelapor_nama      text NOT NULL,
    dibuat_pada       timestamptz NOT NULL,
    putaran           integer NOT NULL DEFAULT 1,
    dokumen_jenis     text,
    dokumen_no        text NOT NULL DEFAULT '',
    hasil             text,
    keputusan         text NOT NULL DEFAULT '',
    diputus_id        text,
    diputus_nama      text,
    diputus_pada      timestamptz,
    pelaksanaan       text NOT NULL DEFAULT '',
    dilaksanakan_id   text,
    dilaksanakan_nama text,
    dilaksanakan_pada timestamptz,
    jawaban_toko      text NOT NULL DEFAULT '',
    dijawab_id        text,
    dijawab_nama      text,
    ditutup_pada      timestamptz,
    CONSTRAINT uq_keluhan_nomor UNIQUE (nomor),
    CONSTRAINT keluhan_isi CHECK (nomor ~ '^KL-[0-9]{4}-[0-9]{5,}$' AND btrim(uraian) <> '' AND sumber IN ('kunjungan', 'telepon', 'pesan', 'datang')
        AND jenis IN ('barang_kurang', 'barang_rusak', 'salah_kirim', 'harga_beda', 'promo_tidak_diterima', 'bonus_kurang', 'kirim_terlambat', 'retur_belum_selesai', 'pelunasan_belum_tercatat', 'pelayanan_sales', 'lainnya')),
    CONSTRAINT keluhan_status CHECK (status IN ('diterima', 'diputuskan', 'dilaksanakan', 'selesai', 'dibatalkan') AND (status IN ('selesai', 'dibatalkan')) = (ditutup_pada IS NOT NULL)),
    CONSTRAINT keluhan_dokumen CHECK (dokumen_jenis IS NULL OR (dokumen_jenis IN ('faktur', 'retur', 'tanpa') AND (dokumen_jenis = 'tanpa') = (dokumen_no = ''))),
    CONSTRAINT keluhan_putus CHECK ((status IN ('diputuskan', 'dilaksanakan', 'selesai')) = (diputus_pada IS NOT NULL) AND (diputus_pada IS NULL) = (hasil IS NULL)
        AND (hasil IS NULL OR (hasil IN ('dipenuhi', 'sebagian', 'tidak_dipenuhi') AND dokumen_jenis IS NOT NULL AND btrim(keputusan) <> '' AND diputus_id IS NOT NULL))),
    CONSTRAINT keluhan_laksana CHECK ((status IN ('dilaksanakan', 'selesai')) = (dilaksanakan_pada IS NOT NULL) AND (dilaksanakan_pada IS NULL OR (btrim(pelaksanaan) <> '' AND dilaksanakan_id IS NOT NULL))),
    CONSTRAINT keluhan_jawab CHECK (status <> 'selesai' OR (dijawab_id IS NOT NULL AND dijawab_id <> dilaksanakan_id AND btrim(jawaban_toko) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_keluhan_terbuka ON keluhan (dibuat_pada) WHERE status IN ('diterima', 'diputuskan', 'dilaksanakan');
CREATE INDEX IF NOT EXISTS idx_keluhan_toko ON keluhan (kode_toko, divisi, dibuat_pada DESC);
CREATE TABLE IF NOT EXISTS keluhan_event (
    id         bigserial PRIMARY KEY,
    keluhan_id uuid NOT NULL REFERENCES keluhan (id),
    aksi       text NOT NULL,
    isi        text NOT NULL DEFAULT '',
    oleh       text NOT NULL,
    nama       text NOT NULL,
    pada       timestamptz NOT NULL
);
ALTER TABLE kasus DROP CONSTRAINT IF EXISTS kasus_jenis, ADD CONSTRAINT kasus_jenis CHECK (jenis IN ('toko_rute', 'order_ditahan', 'faktur_antrean', 'order_tanpa_faktur', 'pelunasan_tidak_pasti', 'selisih_kasir', 'keluhan'));
ALTER TABLE kasus DROP CONSTRAINT IF EXISTS kasus_divisi, ADD CONSTRAINT kasus_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance', 'distribusi', 'sales'));
ALTER TABLE kasus_bantuan DROP CONSTRAINT IF EXISTS kasus_bantuan_divisi, ADD CONSTRAINT kasus_bantuan_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance', 'distribusi', 'sales'));
ALTER TABLE kasus_petugas DROP CONSTRAINT IF EXISTS kasus_petugas_divisi, ADD CONSTRAINT kasus_petugas_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance', 'distribusi', 'sales'));
-- Keluhan dicatat orang, bukan dugaan sistem, jadi pemeriksaannya langsung menyala dan tidak bisa dijeda (lib/kasus/db aturSapuan).
INSERT INTO kasus_sapuan (jenis, aktif) VALUES ('keluhan', true) ON CONFLICT (jenis) DO NOTHING;
DO $kl$ BEGIN
  IF to_regprocedure('kasir_append_only()') IS NOT NULL THEN
    CREATE OR REPLACE TRIGGER trg_keluhan_event_append_only BEFORE UPDATE OR DELETE ON keluhan_event FOR EACH ROW EXECUTE FUNCTION kasir_append_only();
    CREATE OR REPLACE TRIGGER trg_keluhan_event_no_truncate BEFORE TRUNCATE ON keluhan_event FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only();
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON keluhan TO accapi_app;
    GRANT SELECT, INSERT ON keluhan_event TO accapi_app;
    REVOKE DELETE, TRUNCATE ON keluhan, keluhan_event FROM accapi_app;
    REVOKE UPDATE ON keluhan_event FROM accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE keluhan_event_id_seq TO accapi_app;
  END IF;
END $kl$;
CREATE INDEX IF NOT EXISTS idx_keluhan_event ON keluhan_event (keluhan_id, id);
RESET lock_timeout;
