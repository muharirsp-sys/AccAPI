-- =====================================================================
-- Pengiriman, bukti terima, dan SRB (owner Q105, Q106, Q174, Q176, Q179-Q190, Q1026, Q1071, Q1074-Q1079).
--
--   kirim_kendaraan  : master armada.
--   kirim_perjalanan : satu kendaraan, satu driver, satu keberangkatan. disusun -> berangkat -> kembali -> ditutup; dibatalkan hanya dari disusun.
--   kirim_nota       : satu faktur Accurate di satu perjalanan. Hasil kirim, nota asli, dan uang COD adalah tiga status terpisah (Q181). Satu faktur hanya
--                      punya satu baris `aktif`; yang gagal dijadwalkan ulang sebagai baris baru.
--   kirim_barang     : baris barang faktur yang dimuat (dibekukan saat berangkat): dikirim, diterima toko, fisik yang kembali ke gudang.
--   srb              : otorisasi pengambilan retur untuk satu toko di satu divisi. Status fisik terpisah dari retur di Accurate (`retur_accurate`).
--   srb_ambil        : barang yang diambil dari toko, bisa bertahap, lalu diperiksa gudang.
--   retur_kunjungan  : + srb_id, faktur_asal; alasan retur diperluas (Q105).
--
-- EXPAND saja, idempoten, tidak mengubah data lama. Entri migrate-pg: "pengiriman dan SRB". Wajib jalan SEBELUM image baru. SESUDAH 0056.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS kirim_kendaraan (
    id           bigserial PRIMARY KEY,
    plat         text NOT NULL,
    jenis        text NOT NULL,
    kapasitas_kg numeric(10,1),
    driver_id    text,
    catatan      text NOT NULL DEFAULT '',
    aktif        boolean NOT NULL DEFAULT true,
    diubah_oleh  text NOT NULL,
    diubah_pada  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT kirim_kendaraan_isi CHECK (btrim(plat) <> '' AND plat = upper(plat) AND btrim(jenis) <> '' AND (kapasitas_kg IS NULL OR kapasitas_kg > 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_kirim_kendaraan_plat ON kirim_kendaraan (replace(plat, ' ', ''));
CREATE TABLE IF NOT EXISTS kirim_perjalanan (
    id             bigserial PRIMARY KEY,
    tanggal        date NOT NULL,
    kendaraan_id   bigint NOT NULL REFERENCES kirim_kendaraan(id),
    driver_id      text NOT NULL,
    driver_nama    text NOT NULL,
    kernet         text NOT NULL DEFAULT '',
    status         text NOT NULL DEFAULT 'disusun',
    berangkat_pada timestamptz,
    kembali_pada   timestamptz,
    ditutup_pada   timestamptz,
    ditutup_nama   text,
    pengecualian   jsonb,
    dibuat_oleh    text NOT NULL,
    dibuat_nama    text NOT NULL,
    dibuat_pada    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT kirim_perjalanan_status CHECK (status IN ('disusun', 'berangkat', 'kembali', 'ditutup', 'dibatalkan')
        AND (status NOT IN ('berangkat', 'kembali', 'ditutup') OR berangkat_pada IS NOT NULL) AND (status NOT IN ('kembali', 'ditutup') OR kembali_pada IS NOT NULL)
        AND (status = 'ditutup') = (ditutup_pada IS NOT NULL) AND (pengecualian IS NULL OR status = 'ditutup'))
);
CREATE INDEX IF NOT EXISTS idx_kirim_perjalanan_status ON kirim_perjalanan (status, tanggal);
CREATE INDEX IF NOT EXISTS idx_kirim_perjalanan_driver ON kirim_perjalanan (driver_id, status);
CREATE TABLE IF NOT EXISTS kirim_nota (
    id                bigserial PRIMARY KEY,
    perjalanan_id     bigint NOT NULL REFERENCES kirim_perjalanan(id),
    faktur_id         bigint NOT NULL,
    nomor             text NOT NULL,
    tanggal_faktur    date NOT NULL,
    batas             date NOT NULL,
    customer_no       text NOT NULL,
    toko              text NOT NULL,
    alamat            text NOT NULL DEFAULT '',
    area              text NOT NULL DEFAULT '',
    divisi            text NOT NULL DEFAULT '',
    nilai             numeric(18,2) NOT NULL,
    termin            text NOT NULL DEFAULT '',
    aktif             boolean NOT NULL DEFAULT true,
    hasil             text NOT NULL DEFAULT 'menunggu',
    alasan            text,
    catatan           text,
    penerima          text,
    foto              text,
    lat               double precision,
    lng               double precision,
    tiba_pada         timestamptz,
    kejadian_pada     timestamptz,
    masuk_pada        timestamptz,
    dicatat_oleh      text,
    dicatat_nama      text,
    kiriman           text,
    nota              text NOT NULL DEFAULT 'dibawa',
    nota_catatan      text,
    nota_kembali_oleh text,
    nota_kembali_nama text,
    nota_kembali_pada timestamptz,
    incaso_nama       text,
    incaso_pada       timestamptz,
    cod               boolean NOT NULL DEFAULT false,
    cod_nominal       numeric(18,2),
    cod_metode        text,
    cod_kasir_nama    text,
    cod_kasir_pada    timestamptz,
    tindak_catatan    text,
    tindak_nama       text,
    tindak_pada       timestamptz,
    CONSTRAINT kirim_nota_hasil CHECK (hasil IN ('menunggu', 'diterima', 'sebagian', 'gagal') AND (hasil = 'menunggu') = (kejadian_pada IS NULL)
        AND (hasil = 'menunggu' OR (dicatat_oleh IS NOT NULL AND masuk_pada IS NOT NULL AND kiriman IS NOT NULL))
        AND (hasil NOT IN ('diterima', 'sebagian') OR char_length(btrim(coalesce(penerima, ''))) >= 2) AND (hasil = 'gagal') = (alasan IS NOT NULL)),
    CONSTRAINT kirim_nota_nota CHECK (nota IN ('dibawa', 'ditahan_toko', 'hilang', 'kembali', 'incaso') AND (nota NOT IN ('kembali', 'incaso') OR nota_kembali_pada IS NOT NULL)
        AND (nota = 'incaso') = (incaso_pada IS NOT NULL) AND (nota NOT IN ('ditahan_toko', 'hilang') OR btrim(coalesce(nota_catatan, '')) <> '')),
    CONSTRAINT kirim_nota_cod CHECK ((cod_nominal IS NULL) = (cod_metode IS NULL) AND (cod_nominal IS NULL OR (cod AND cod_nominal >= 0 AND cod_metode IN ('tunai', 'transfer', 'giro')))
        AND (cod_kasir_pada IS NULL OR cod_nominal IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_kirim_nota_faktur ON kirim_nota (faktur_id) WHERE aktif;
CREATE UNIQUE INDEX IF NOT EXISTS uq_kirim_nota_kiriman ON kirim_nota (kiriman) WHERE kiriman IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kirim_nota_perjalanan ON kirim_nota (perjalanan_id);
CREATE INDEX IF NOT EXISTS idx_kirim_nota_toko ON kirim_nota (customer_no, tanggal_faktur);
CREATE INDEX IF NOT EXISTS idx_kirim_nota_tindak ON kirim_nota (id) WHERE aktif AND hasil IN ('sebagian', 'gagal') AND tindak_pada IS NULL;
CREATE TABLE IF NOT EXISTS kirim_barang (
    nota_id  bigint NOT NULL REFERENCES kirim_nota(id) ON DELETE CASCADE,
    baris    integer NOT NULL,
    kode     text NOT NULL,
    nama     text NOT NULL,
    satuan   text NOT NULL,
    dikirim  numeric(14,4) NOT NULL,
    diterima numeric(14,4),
    alasan   text,
    fisik    numeric(14,4),
    PRIMARY KEY (nota_id, baris),
    CONSTRAINT kirim_barang_jumlah CHECK (dikirim > 0 AND (diterima IS NULL OR diterima BETWEEN 0 AND dikirim) AND (fisik IS NULL OR fisik >= 0))
);
CREATE TABLE IF NOT EXISTS srb (
    id                   bigserial PRIMARY KEY,
    nomor                text NOT NULL UNIQUE,
    cust_code            text NOT NULL,
    customer_no          text NOT NULL,
    toko                 text NOT NULL,
    principle            text NOT NULL,
    sales_code           text NOT NULL,
    berlaku_sampai       date NOT NULL,
    status               text NOT NULL DEFAULT 'terbit',
    alasan               text,
    perjalanan_id        bigint REFERENCES kirim_perjalanan(id),
    retur_accurate       text,
    retur_accurate_nama  text,
    retur_accurate_pada  timestamptz,
    dibuat_oleh          text NOT NULL,
    dibuat_nama          text NOT NULL,
    dibuat_pada          timestamptz NOT NULL DEFAULT now(),
    selesai_nama         text,
    selesai_pada         timestamptz,
    CONSTRAINT srb_status CHECK (status IN ('terbit', 'selesai', 'dibatalkan') AND (status = 'terbit') = (selesai_pada IS NULL)
        AND (status <> 'dibatalkan' OR char_length(btrim(coalesce(alasan, ''))) >= 5) AND (retur_accurate IS NULL) = (retur_accurate_pada IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_srb_status ON srb (status, berlaku_sampai);
CREATE INDEX IF NOT EXISTS idx_srb_toko ON srb (customer_no);
CREATE INDEX IF NOT EXISTS idx_srb_perjalanan ON srb (perjalanan_id) WHERE perjalanan_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS srb_ambil (
    id              bigserial PRIMARY KEY,
    kiriman         text NOT NULL,
    srb_id          bigint NOT NULL REFERENCES srb(id),
    retur_id        text NOT NULL REFERENCES retur_kunjungan(id),
    jumlah          numeric(14,2) NOT NULL,
    kondisi         text NOT NULL,
    catatan         text,
    foto            text NOT NULL,
    perjalanan_id   bigint REFERENCES kirim_perjalanan(id),
    oleh            text NOT NULL,
    nama            text NOT NULL,
    kejadian_pada   timestamptz NOT NULL,
    masuk_pada      timestamptz NOT NULL DEFAULT now(),
    periksa_hasil   text,
    periksa_jumlah  numeric(14,2),
    periksa_catatan text,
    periksa_oleh    text,
    periksa_nama    text,
    periksa_pada    timestamptz,
    CONSTRAINT uq_srb_ambil UNIQUE (kiriman, retur_id),
    CONSTRAINT srb_ambil_isi CHECK (jumlah > 0 AND kondisi IN ('sesuai', 'beda_kondisi') AND (kondisi = 'sesuai' OR char_length(btrim(coalesce(catatan, ''))) >= 5)),
    CONSTRAINT srb_ambil_periksa CHECK ((periksa_hasil IS NULL AND periksa_jumlah IS NULL AND periksa_pada IS NULL) OR (periksa_hasil IN ('sesuai', 'kurang', 'lebih', 'beda_barang', 'beda_kondisi', 'pernah_diretur')
        AND periksa_jumlah >= 0 AND periksa_oleh IS NOT NULL AND periksa_pada IS NOT NULL AND (periksa_hasil = 'sesuai' OR char_length(btrim(coalesce(periksa_catatan, ''))) >= 5)))
);
CREATE INDEX IF NOT EXISTS idx_srb_ambil_srb ON srb_ambil (srb_id);
CREATE INDEX IF NOT EXISTS idx_srb_ambil_periksa ON srb_ambil (id) WHERE periksa_pada IS NULL;
ALTER TABLE retur_kunjungan ADD COLUMN IF NOT EXISTS srb_id bigint REFERENCES srb(id), ADD COLUMN IF NOT EXISTS faktur_asal text;
ALTER TABLE retur_kunjungan DROP CONSTRAINT IF EXISTS retur_kunjungan_kondisi, ADD CONSTRAINT retur_kunjungan_kondisi CHECK (kondisi IN
    ('rusak', 'kedaluwarsa', 'hampir_kedaluwarsa', 'salah_kirim', 'tidak_laku', 'salah_order', 'kemasan', 'program_berubah', 'ditarik_principal', 'lainnya'));
CREATE INDEX IF NOT EXISTS idx_retur_kunjungan_srb ON retur_kunjungan (srb_id) WHERE srb_id IS NOT NULL;
DO $kirim$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON kirim_kendaraan, kirim_perjalanan, kirim_nota, kirim_barang, srb, srb_ambil TO accapi_app;
    GRANT DELETE ON kirim_nota, kirim_barang TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE kirim_kendaraan_id_seq, kirim_perjalanan_id_seq, kirim_nota_id_seq, srb_id_seq, srb_ambil_id_seq TO accapi_app;
  END IF;
END $kirim$;
RESET lock_timeout;
