-- =====================================================================
-- Gudang (owner Q148-Q161, Q170-Q173, Q192, Q195): isi gudang yang dicatat petugas. Accurate tetap acuan jumlah; tidak ada tabel di sini yang ditulis ke sana.
--
--   gudang_rak           : zona dan rak tiap gudang.
--   gudang_aturan        : wajib tanggal atau batch, dan batas peringatan, per divisi dan kategori ('' = semua kategori).
--   gudang_isi           : barang layak jual menurut tanggal kedaluwarsa, batch, dan rak. `jumlah` = yang dicatat orang; `sisa` = perkiraan sekarang, hanya turun mengikuti
--                          stok Accurate. Tanpa jumlah = hanya letaknya yang diketahui. resmi false = barangnya belum masuk stok Accurate (tidak tertulis di LPB);
--                          `resmi_pada` = sejak kapan sudah masuk. `kirim_id` = tanda kiriman layar, supaya kirim ulang tidak menggandakan.
--   gudang_masalah       : barang rusak, lewat tanggal, atau salah kirim. Selama terbuka, jumlahnya tidak bisa dipesan. Pemutus bukan pelapornya.
--   gudang_datang(_barang): barang datang menurut hitungan petugas, dicocokkan dengan LPB.
--   gudang_hitung(_barang, _catat): hitung stok. Hitungan tidak pernah diubah; mengulang = putaran baru oleh orang lain. Penyetuju bukan penghitung.
--                          `dari_putaran` = hitungan sebelum putaran ini tidak dipakai lagi karena barangnya diminta dihitung ulang dari awal.
--   gudang_barcode       : barcode yang diusulkan petugas; dipakai sesudah disahkan.
--   gudang_pindah_terima : hitungan penerima barang pindah gudang. Hanya bertambah.
--   gudang_lpb, gudang_pindah, gudang_stok : cermin Accurate (LPB, pindah gudang, stok selain gudang utama). Boleh dibuang dan dibaca ulang.
--
-- EXPAND saja, idempoten, tidak mengubah data lama. Entri migrate-pg: "gudang". Wajib jalan SEBELUM image baru. SESUDAH 0062.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS gudang_rak (
    id          uuid PRIMARY KEY,
    gudang      text NOT NULL,
    zona        text NOT NULL,
    kode        text NOT NULL,
    aktif       boolean NOT NULL DEFAULT true,
    diubah_nama text NOT NULL,
    diubah_pada timestamptz NOT NULL,
    CONSTRAINT gudang_rak_isi CHECK (btrim(gudang) <> '' AND btrim(zona) <> '' AND btrim(kode) <> '' AND kode = upper(kode))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gudang_rak ON gudang_rak (gudang, kode);
CREATE TABLE IF NOT EXISTS gudang_aturan (
    divisi        text NOT NULL,
    kategori      text NOT NULL DEFAULT '',
    wajib_tanggal boolean NOT NULL,
    wajib_batch   boolean NOT NULL,
    ingat_hari    integer NOT NULL,
    tumpuk_hari   integer NOT NULL,
    diubah_nama   text NOT NULL,
    diubah_pada   timestamptz NOT NULL,
    CONSTRAINT gudang_aturan_pkey PRIMARY KEY (divisi, kategori),
    CONSTRAINT gudang_aturan_isi CHECK (btrim(divisi) <> '' AND ingat_hari BETWEEN 1 AND 730 AND tumpuk_hari BETWEEN 7 AND 1500)
);
CREATE TABLE IF NOT EXISTS gudang_isi (
    id          bigserial PRIMARY KEY,
    gudang      text NOT NULL,
    item_no     text NOT NULL,
    rak_id      uuid REFERENCES gudang_rak (id),
    kedaluwarsa date,
    batch       text NOT NULL DEFAULT '',
    jumlah      numeric(18,4),
    sisa        numeric(18,4),
    resmi       boolean NOT NULL DEFAULT true,
    resmi_pada  timestamptz,
    tutup       boolean NOT NULL DEFAULT false,
    masuk       date NOT NULL,
    sumber      text NOT NULL,
    sumber_id   uuid,
    oleh_id     text NOT NULL,
    oleh_nama   text NOT NULL,
    pada        timestamptz NOT NULL,
    kirim_id    uuid,
    CONSTRAINT gudang_isi_isi CHECK (sumber IN ('datang', 'hitung', 'periksa', 'letak') AND (jumlah IS NULL) = (sisa IS NULL) AND (jumlah IS NULL OR (jumlah > 0 AND sisa BETWEEN 0 AND jumlah))
        AND (jumlah IS NOT NULL OR (sumber = 'letak' AND rak_id IS NOT NULL)) AND (resmi OR (sumber_id IS NOT NULL AND sisa = jumlah)))
);
CREATE INDEX IF NOT EXISTS idx_gudang_isi ON gudang_isi (gudang, item_no) WHERE NOT tutup;
CREATE INDEX IF NOT EXISTS idx_gudang_isi_sumber ON gudang_isi (sumber_id) WHERE sumber_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gudang_isi_kirim ON gudang_isi (kirim_id) WHERE kirim_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS gudang_masalah (
    id            uuid PRIMARY KEY,
    gudang        text NOT NULL,
    item_no       text NOT NULL,
    rak_id        uuid REFERENCES gudang_rak (id),
    jumlah        numeric(18,4) NOT NULL,
    sebab         text NOT NULL,
    kedaluwarsa   date,
    batch         text NOT NULL DEFAULT '',
    catatan       text NOT NULL DEFAULT '',
    foto          text,
    datang_id     uuid,
    resmi         boolean NOT NULL DEFAULT true,
    status        text NOT NULL DEFAULT 'menunggu',
    lapor_id      text NOT NULL,
    lapor_nama    text NOT NULL,
    lapor_pada    timestamptz NOT NULL,
    tujuan        text,
    putus_catatan text NOT NULL DEFAULT '',
    putus_id      text,
    putus_nama    text,
    putus_pada    timestamptz,
    dokumen       text,
    selesai_nama  text,
    selesai_pada  timestamptz,
    CONSTRAINT gudang_masalah_isi CHECK (jumlah > 0 AND sebab IN ('rusak', 'kedaluwarsa', 'dekat_tanggal', 'salah_kirim', 'lain') AND status IN ('menunggu', 'layak', 'tidak_layak', 'selesai')
        AND (sebab <> 'lain' OR btrim(catatan) <> '')),
    CONSTRAINT gudang_masalah_putus CHECK ((status = 'menunggu') = (putus_id IS NULL) AND (putus_id IS NULL OR (putus_id <> lapor_id AND putus_pada IS NOT NULL))
        AND (status IN ('tidak_layak', 'selesai')) = (tujuan IS NOT NULL) AND (tujuan IS NULL OR tujuan IN ('pindah', 'kembali', 'musnah'))
        AND (status = 'selesai') = (selesai_pada IS NOT NULL) AND (status <> 'selesai' OR btrim(coalesce(dokumen, '')) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_gudang_masalah ON gudang_masalah (gudang, item_no) WHERE status IN ('menunggu', 'tidak_layak');
CREATE INDEX IF NOT EXISTS idx_gudang_masalah_datang ON gudang_masalah (datang_id) WHERE datang_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS gudang_datang (
    id             uuid PRIMARY KEY,
    gudang         text NOT NULL,
    divisi         text NOT NULL,
    tanggal        date NOT NULL,
    surat_jalan    text NOT NULL DEFAULT '',
    catatan        text NOT NULL DEFAULT '',
    lpb_id         bigint,
    lpb_no         text,
    status         text NOT NULL DEFAULT 'tunggu',
    penyebab       text,
    tuntas_catatan text,
    tuntas_nama    text,
    tuntas_pada    timestamptz,
    oleh_id        text NOT NULL,
    oleh_nama      text NOT NULL,
    pada           timestamptz NOT NULL,
    CONSTRAINT gudang_datang_status CHECK (status IN ('tunggu', 'cocok', 'beda', 'tuntas') AND (lpb_id IS NULL) = (lpb_no IS NULL) AND (status IN ('cocok', 'beda')) <= (lpb_id IS NOT NULL)
        AND (status = 'tuntas') = (tuntas_pada IS NOT NULL) AND (status <> 'tuntas' OR (penyebab IN ('pembelian', 'gudang', 'principal') AND btrim(tuntas_catatan) <> '')))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gudang_datang_lpb ON gudang_datang (lpb_id) WHERE lpb_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gudang_datang ON gudang_datang (gudang, tanggal);
CREATE TABLE IF NOT EXISTS gudang_datang_barang (
    datang_id    uuid NOT NULL REFERENCES gudang_datang (id),
    baris        integer NOT NULL,
    item_no      text,
    sementara_id bigint REFERENCES barang_sementara (id),
    nama         text NOT NULL,
    baik         numeric(18,4) NOT NULL,
    masalah      numeric(18,4) NOT NULL,
    sebab        text,
    kedaluwarsa  date,
    batch        text NOT NULL DEFAULT '',
    rak_id       uuid REFERENCES gudang_rak (id),
    CONSTRAINT gudang_datang_barang_pkey PRIMARY KEY (datang_id, baris),
    CONSTRAINT gudang_datang_barang_isi CHECK ((item_no IS NOT NULL OR sementara_id IS NOT NULL) AND baik >= 0 AND masalah >= 0 AND baik + masalah > 0 AND (masalah > 0) = (sebab IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_gudang_datang_barang ON gudang_datang_barang (item_no);
CREATE TABLE IF NOT EXISTS gudang_hitung (
    id           uuid PRIMARY KEY,
    gudang       text NOT NULL,
    nama         text NOT NULL,
    status       text NOT NULL DEFAULT 'berjalan',
    catatan      text NOT NULL DEFAULT '',
    dibuat_id    text NOT NULL,
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    selesai_nama text,
    selesai_pada timestamptz,
    CONSTRAINT gudang_hitung_status CHECK (status IN ('berjalan', 'selesai') AND (status = 'selesai') = (selesai_pada IS NOT NULL) AND btrim(nama) <> '')
);
CREATE TABLE IF NOT EXISTS gudang_hitung_barang (
    hitung_id    uuid NOT NULL REFERENCES gudang_hitung (id),
    item_no      text NOT NULL,
    dasar        text NOT NULL,
    status       text NOT NULL DEFAULT 'belum',
    dari_putaran smallint NOT NULL DEFAULT 1,
    selisih      numeric(18,4),
    mulai_id     text,
    mulai_nama   text,
    mulai_pada   timestamptz,
    mulai_stok   numeric(18,4),
    sebab        text,
    sebab_id     text,
    sebab_nama   text,
    setuju_id    text,
    setuju_nama  text,
    setuju_pada  timestamptz,
    dokumen      text,
    dokumen_nama text,
    dokumen_pada timestamptz,
    CONSTRAINT gudang_hitung_barang_pkey PRIMARY KEY (hitung_id, item_no),
    CONSTRAINT gudang_hitung_barang_status CHECK (status IN ('belum', 'ulang', 'cocok', 'beda', 'dijelaskan', 'disetujui', 'tercatat', 'dilewati') AND (status IN ('beda', 'dijelaskan', 'disetujui', 'tercatat')) = (coalesce(selisih, 0) <> 0)
        AND (status NOT IN ('dijelaskan', 'disetujui', 'tercatat') OR btrim(coalesce(sebab, '')) <> '') AND (status IN ('disetujui', 'tercatat')) = (setuju_id IS NOT NULL) AND (setuju_id IS NULL OR setuju_id <> sebab_id)
        AND (status = 'tercatat') = (dokumen IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_gudang_hitung_barang ON gudang_hitung_barang (item_no);
CREATE TABLE IF NOT EXISTS gudang_hitung_catat (
    id         uuid PRIMARY KEY,
    hitung_id  uuid NOT NULL,
    item_no    text NOT NULL,
    putaran    smallint NOT NULL,
    jumlah     numeric(18,4) NOT NULL,
    disiapkan  numeric(18,4) NOT NULL,
    stok       numeric(18,4) NOT NULL,
    bergerak   numeric(18,4) NOT NULL,
    rincian    jsonb NOT NULL,
    oleh_id    text NOT NULL,
    oleh_nama  text NOT NULL,
    pada       timestamptz NOT NULL,
    CONSTRAINT gudang_hitung_catat_barang FOREIGN KEY (hitung_id, item_no) REFERENCES gudang_hitung_barang (hitung_id, item_no),
    CONSTRAINT gudang_hitung_catat_isi CHECK (putaran > 0 AND jumlah >= 0 AND disiapkan BETWEEN 0 AND jumlah AND jsonb_typeof(rincian) = 'array')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gudang_hitung_catat ON gudang_hitung_catat (hitung_id, item_no, putaran);
CREATE TABLE IF NOT EXISTS gudang_barcode (
    id         bigserial PRIMARY KEY,
    barcode    text NOT NULL,
    item_no    text NOT NULL,
    satuan     text NOT NULL,
    status     text NOT NULL DEFAULT 'menunggu',
    usul_id    text NOT NULL,
    usul_nama  text NOT NULL,
    usul_pada  timestamptz NOT NULL,
    putus_id   text,
    putus_nama text,
    putus_pada timestamptz,
    CONSTRAINT gudang_barcode_isi CHECK (barcode ~ '^[0-9]{8,14}$' AND btrim(satuan) <> '' AND status IN ('menunggu', 'sah', 'ditolak') AND (status = 'menunggu') = (putus_id IS NULL) AND (putus_id IS NULL OR putus_id <> usul_id))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gudang_barcode ON gudang_barcode (barcode, item_no) WHERE status <> 'ditolak';
CREATE TABLE IF NOT EXISTS gudang_lpb (
    lpb_id      bigint NOT NULL,
    baris_id    bigint NOT NULL,
    nomor       text NOT NULL,
    tanggal     date NOT NULL,
    pemasok     text NOT NULL DEFAULT '',
    divisi      text NOT NULL DEFAULT '',
    gudang      text NOT NULL,
    item_no     text NOT NULL,
    nama        text NOT NULL,
    jumlah      numeric(18,4) NOT NULL,
    po          text NOT NULL DEFAULT '',
    dibaca_pada timestamptz NOT NULL,
    CONSTRAINT gudang_lpb_pkey PRIMARY KEY (lpb_id, baris_id)
);
CREATE INDEX IF NOT EXISTS idx_gudang_lpb_tanggal ON gudang_lpb (tanggal, gudang);
CREATE INDEX IF NOT EXISTS idx_gudang_lpb_barang ON gudang_lpb (item_no, tanggal);
CREATE TABLE IF NOT EXISTS gudang_pindah (
    id          bigint PRIMARY KEY,
    nomor       text NOT NULL,
    tanggal     date NOT NULL,
    asal        text NOT NULL,
    tujuan      text NOT NULL,
    status      text NOT NULL,
    keterangan  text NOT NULL DEFAULT '',
    barang      jsonb NOT NULL,
    dibaca_pada timestamptz NOT NULL,
    CONSTRAINT gudang_pindah_isi CHECK (jsonb_typeof(barang) = 'array')
);
CREATE INDEX IF NOT EXISTS idx_gudang_pindah ON gudang_pindah (tanggal);
CREATE TABLE IF NOT EXISTS gudang_pindah_terima (
    id        uuid PRIMARY KEY,
    pindah_id bigint NOT NULL,
    barang    jsonb NOT NULL,
    cocok     boolean NOT NULL,
    catatan   text NOT NULL DEFAULT '',
    oleh_id   text NOT NULL,
    oleh_nama text NOT NULL,
    pada      timestamptz NOT NULL,
    CONSTRAINT gudang_pindah_terima_isi CHECK (jsonb_typeof(barang) = 'array' AND (cocok OR btrim(catatan) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_gudang_pindah_terima ON gudang_pindah_terima (pindah_id, pada);
CREATE TABLE IF NOT EXISTS gudang_stok (
    gudang      text NOT NULL,
    item_no     text NOT NULL,
    jumlah      numeric(18,4) NOT NULL,
    dibaca_pada timestamptz NOT NULL,
    CONSTRAINT gudang_stok_pkey PRIMARY KEY (gudang, item_no)
);
CREATE INDEX IF NOT EXISTS idx_gudang_stok_barang ON gudang_stok (item_no);
DO $gudang$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON gudang_rak, gudang_aturan, gudang_isi, gudang_masalah, gudang_datang, gudang_datang_barang, gudang_hitung, gudang_hitung_barang, gudang_barcode TO accapi_app;
    GRANT SELECT, INSERT ON gudang_hitung_catat, gudang_pindah_terima TO accapi_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON gudang_lpb, gudang_pindah, gudang_stok TO accapi_app;
    REVOKE DELETE, TRUNCATE ON gudang_rak, gudang_aturan, gudang_isi, gudang_masalah, gudang_datang, gudang_datang_barang, gudang_hitung, gudang_hitung_barang, gudang_barcode, gudang_hitung_catat, gudang_pindah_terima FROM accapi_app;
    REVOKE UPDATE ON gudang_hitung_catat, gudang_pindah_terima FROM accapi_app;
    REVOKE TRUNCATE ON gudang_lpb, gudang_pindah, gudang_stok FROM accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE gudang_isi_id_seq, gudang_barcode_id_seq TO accapi_app;
  END IF;
END $gudang$;
RESET lock_timeout;
