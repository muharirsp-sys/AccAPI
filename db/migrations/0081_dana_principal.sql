-- 0081: Dana Marketing dan Profil Principal (owner Q241-Q258). EXPAND saja, bisa diulang.
--   Salinan Accurate (boleh diganti isinya): dana_baris = potongan klaim pada pembayaran pemasok (beli) dan kwitansi promo pada pelunasan toko (toko); dana_baca = apa yang sudah dibaca dan kapan.
--   Hitungan (boleh dihitung ulang): principal_angka = penjualan, pokok, retur, dan pembelian tiap principal per periode; principal_barang = 28 dan 90 hari terakhir tiap barang.
--   Catatan orang (tidak pernah dihapus): dana_sumber, dana_mutasi, dana_kaitan, dana_pindah, dana_laporan, principal_kesepakatan.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS dana_baca (
    jenis       text NOT NULL,
    kunci       text NOT NULL,
    nilai       numeric(18,2),
    dibaca_pada timestamptz NOT NULL,
    CONSTRAINT dana_baca_pkey PRIMARY KEY (jenis, kunci)
);
CREATE TABLE IF NOT EXISTS dana_baris (
    jenis       text NOT NULL,
    dokumen_id  bigint NOT NULL,
    urut        integer NOT NULL,
    nomor       text NOT NULL,
    tanggal     date NOT NULL,
    pihak       text NOT NULL,
    faktur      text NOT NULL,
    akun        text NOT NULL,
    nilai       numeric(18,2) NOT NULL,
    ket         text NOT NULL,
    principal   text NOT NULL DEFAULT '',
    dibaca_pada timestamptz NOT NULL,
    CONSTRAINT dana_baris_pkey PRIMARY KEY (jenis, dokumen_id, urut),
    CONSTRAINT dana_baris_jenis CHECK (jenis IN ('toko', 'beli'))
);
CREATE INDEX IF NOT EXISTS idx_dana_baris_tanggal ON dana_baris (jenis, tanggal);
CREATE TABLE IF NOT EXISTS dana_sumber (
    id           uuid PRIMARY KEY,
    principal    text NOT NULL,
    nama         text NOT NULL,
    jenis        text NOT NULL,
    cabang       text NOT NULL DEFAULT '',
    area         text NOT NULL DEFAULT '',
    merek        text NOT NULL DEFAULT '',
    program      text NOT NULL DEFAULT '',
    mulai        date NOT NULL,
    berakhir     date NOT NULL,
    boleh_pindah boolean NOT NULL DEFAULT false,
    ketentuan    text NOT NULL DEFAULT '',
    bukti        text NOT NULL,
    aktif        boolean NOT NULL DEFAULT true,
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    diubah_nama  text NOT NULL,
    diubah_pada  timestamptz NOT NULL,
    CONSTRAINT dana_sumber_isi CHECK (btrim(principal) <> '' AND btrim(nama) <> '' AND btrim(bukti) <> '' AND berakhir >= mulai),
    CONSTRAINT dana_sumber_pindah CHECK (NOT boleh_pindah OR btrim(ketentuan) <> '')
);
CREATE INDEX IF NOT EXISTS idx_dana_sumber_principal ON dana_sumber (principal);
CREATE TABLE IF NOT EXISTS dana_mutasi (
    id           uuid PRIMARY KEY,
    sumber_id    uuid NOT NULL REFERENCES dana_sumber (id),
    jenis        text NOT NULL,
    tanggal      date NOT NULL,
    nilai        numeric(18,2) NOT NULL,
    bukti        text NOT NULL,
    keterangan   text NOT NULL DEFAULT '',
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    batal_nama   text,
    batal_pada   timestamptz,
    batal_alasan text NOT NULL DEFAULT '',
    CONSTRAINT dana_mutasi_isi CHECK (jenis IN ('saldo_awal', 'masuk', 'kembali', 'koreksi') AND nilai <> 0 AND (nilai > 0 OR jenis = 'koreksi') AND btrim(bukti) <> ''),
    CONSTRAINT dana_mutasi_batal CHECK (batal_pada IS NULL OR (batal_nama IS NOT NULL AND btrim(batal_alasan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_dana_mutasi_sumber ON dana_mutasi (sumber_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dana_mutasi_awal ON dana_mutasi (sumber_id) WHERE jenis = 'saldo_awal' AND batal_pada IS NULL;
CREATE TABLE IF NOT EXISTS dana_kaitan (
    id          uuid PRIMARY KEY,
    sumber_id   uuid NOT NULL REFERENCES dana_sumber (id),
    jenis       text NOT NULL,
    rujukan     text NOT NULL,
    nilai       numeric(18,2) NOT NULL,
    cara        text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    izin_nama   text,
    izin_pada   timestamptz,
    izin_alasan text NOT NULL DEFAULT '',
    izin_nilai  numeric(18,2),
    batal_nama  text,
    batal_pada  timestamptz,
    CONSTRAINT dana_kaitan_isi CHECK (jenis IN ('off', 'toko', 'beli') AND cara IN ('otomatis', 'dipilih')),
    CONSTRAINT dana_kaitan_izin CHECK (izin_pada IS NULL OR (izin_nama IS NOT NULL AND btrim(izin_alasan) <> '' AND izin_nilai IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dana_kaitan ON dana_kaitan (jenis, rujukan) WHERE batal_pada IS NULL;
CREATE INDEX IF NOT EXISTS idx_dana_kaitan_sumber ON dana_kaitan (sumber_id) WHERE batal_pada IS NULL;
CREATE TABLE IF NOT EXISTS dana_pindah (
    id            uuid PRIMARY KEY,
    dari_id       uuid NOT NULL REFERENCES dana_sumber (id),
    ke_id         uuid NOT NULL REFERENCES dana_sumber (id),
    nilai         numeric(18,2) NOT NULL,
    alasan        text NOT NULL,
    bukti         text NOT NULL,
    status        text NOT NULL DEFAULT 'menunggu',
    minta_id      text NOT NULL,
    minta_nama    text NOT NULL,
    minta_pada    timestamptz NOT NULL,
    putus_id      text,
    putus_nama    text,
    putus_pada    timestamptz,
    putus_catatan text NOT NULL DEFAULT '',
    dari_sebelum  numeric(18,2),
    dari_sesudah  numeric(18,2),
    ke_sebelum    numeric(18,2),
    ke_sesudah    numeric(18,2),
    CONSTRAINT dana_pindah_isi CHECK (dari_id <> ke_id AND nilai > 0 AND btrim(alasan) <> '' AND btrim(bukti) <> '' AND status IN ('menunggu', 'disetujui', 'ditolak', 'batal')),
    CONSTRAINT dana_pindah_putus CHECK ((status = 'menunggu') = (putus_pada IS NULL) AND (status = 'menunggu') = (putus_id IS NULL)),
    CONSTRAINT dana_pindah_setuju CHECK (status <> 'disetujui' OR (putus_id <> minta_id AND dari_sesudah = dari_sebelum - nilai AND ke_sesudah = ke_sebelum + nilai AND dari_sesudah >= 0))
);
CREATE INDEX IF NOT EXISTS idx_dana_pindah_dari ON dana_pindah (dari_id);
CREATE INDEX IF NOT EXISTS idx_dana_pindah_ke ON dana_pindah (ke_id);
CREATE TABLE IF NOT EXISTS dana_laporan (
    id          uuid PRIMARY KEY,
    sumber_id   uuid NOT NULL REFERENCES dana_sumber (id),
    nama        text NOT NULL,
    dari        date NOT NULL,
    sampai      date NOT NULL,
    saldo_akhir numeric(18,2),
    baris       jsonb NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    batal_nama  text,
    batal_pada  timestamptz,
    CONSTRAINT dana_laporan_isi CHECK (sampai >= dari AND jsonb_typeof(baris) = 'array')
);
CREATE INDEX IF NOT EXISTS idx_dana_laporan_sumber ON dana_laporan (sumber_id);
CREATE TABLE IF NOT EXISTS principal_angka (
    principal     text NOT NULL,
    periode       text NOT NULL,
    dari          date NOT NULL,
    sampai        date NOT NULL,
    dpp           numeric(18,2) NOT NULL,
    bruto         numeric(18,2) NOT NULL,
    dpp_pokok     numeric(18,2) NOT NULL,
    pokok         numeric(18,2) NOT NULL,
    toko          integer NOT NULL,
    barang        integer NOT NULL,
    retur         numeric(18,2) NOT NULL,
    pembelian     numeric(18,2) NOT NULL,
    dihitung_pada timestamptz NOT NULL,
    CONSTRAINT principal_angka_pkey PRIMARY KEY (principal, periode)
);
CREATE TABLE IF NOT EXISTS principal_barang (
    item_no       text PRIMARY KEY,
    principal     text NOT NULL,
    nama          text NOT NULL,
    dpp28         numeric(18,2) NOT NULL,
    dpp28_lalu    numeric(18,2) NOT NULL,
    qty28         numeric(18,4) NOT NULL,
    toko28        integer NOT NULL,
    toko_berhenti integer NOT NULL,
    dpp90         numeric(18,2) NOT NULL,
    retur90       numeric(18,2) NOT NULL,
    harga         numeric(18,4),
    stok          numeric(18,4) NOT NULL,
    lpb_akhir     date,
    dihitung_pada timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_principal_barang_principal ON principal_barang (principal);
CREATE TABLE IF NOT EXISTS principal_kesepakatan (
    id              uuid PRIMARY KEY,
    principal       text NOT NULL,
    jenis           text NOT NULL,
    judul           text NOT NULL,
    tanggal         date NOT NULL,
    peserta         text NOT NULL DEFAULT '',
    notulen         text NOT NULL,
    janji           jsonb NOT NULL DEFAULT '[]'::jsonb,
    status          text NOT NULL DEFAULT 'draf',
    dibuat_nama     text NOT NULL,
    dibuat_pada     timestamptz NOT NULL,
    diubah_nama     text NOT NULL,
    diubah_pada     timestamptz NOT NULL,
    konfirmasi_nama text,
    konfirmasi_pada timestamptz,
    batal_nama      text,
    batal_pada      timestamptz,
    batal_alasan    text NOT NULL DEFAULT '',
    CONSTRAINT principal_kesepakatan_isi CHECK (btrim(judul) <> '' AND btrim(notulen) <> '' AND jsonb_typeof(janji) = 'array' AND status IN ('draf', 'berlaku', 'batal')),
    CONSTRAINT principal_kesepakatan_konfirmasi CHECK (status <> 'berlaku' OR (konfirmasi_nama IS NOT NULL AND konfirmasi_pada IS NOT NULL)),
    CONSTRAINT principal_kesepakatan_batal CHECK (status <> 'batal' OR (batal_nama IS NOT NULL AND batal_pada IS NOT NULL AND btrim(batal_alasan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_principal_kesepakatan ON principal_kesepakatan (principal, tanggal);
DO $dana$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON dana_baca, dana_baris, principal_angka, principal_barang TO accapi_app;
    GRANT SELECT, INSERT, UPDATE ON dana_sumber, dana_mutasi, dana_kaitan, dana_pindah, dana_laporan, principal_kesepakatan TO accapi_app;
    REVOKE DELETE, TRUNCATE ON dana_sumber, dana_mutasi, dana_kaitan, dana_pindah, dana_laporan, principal_kesepakatan FROM accapi_app;
    REVOKE TRUNCATE ON dana_baca, dana_baris, principal_angka, principal_barang FROM accapi_app;
  END IF;
END $dana$;
RESET lock_timeout;
