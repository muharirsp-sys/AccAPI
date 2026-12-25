-- 0074: alur toko NKA (owner Q1154, Q1153, Q1162). Jaringan toko, gudang pusat dan outletnya, hubungan ke kode Accurate, urusan kantor pusat, dan hasil cek outlet.
-- Hanya menambah tabel. Kembaran entri "nka" di scripts/migrate-pg.mjs. Riwayat perubahan ditulis ke kontrol_audit_log.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS nka_akun (
    id           uuid PRIMARY KEY,
    nama         text NOT NULL,
    pj_id        text NOT NULL,
    pj_nama      text NOT NULL,
    dibuat_id    text NOT NULL,
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    CONSTRAINT nka_akun_isi CHECK (btrim(nama) <> '' AND btrim(pj_id) <> '')
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_nka_akun_nama ON nka_akun (upper(nama));
CREATE TABLE IF NOT EXISTS nka_titik (
    id           uuid PRIMARY KEY,
    akun_id      uuid NOT NULL REFERENCES nka_akun (id),
    jenis        text NOT NULL,
    nama         text NOT NULL,
    alamat       text NOT NULL DEFAULT '',
    aktif        boolean NOT NULL DEFAULT true,
    dibuat_id    text NOT NULL,
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    CONSTRAINT nka_titik_isi CHECK (btrim(nama) <> '' AND jenis IN ('gudang', 'outlet'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_nka_titik_nama ON nka_titik (akun_id, upper(nama)) WHERE aktif;
-- Hubungan data: titik ke kode Accurate, atau outlet ke gudang pemasoknya. Dipakai menghubungkan transaksi hanya sesudah disahkan orang lain.
CREATE TABLE IF NOT EXISTS nka_hubungan (
    id           uuid PRIMARY KEY,
    titik_id     uuid NOT NULL REFERENCES nka_titik (id),
    jenis        text NOT NULL,
    kode_toko    text,
    gudang_id    uuid REFERENCES nka_titik (id),
    status       text NOT NULL DEFAULT 'menunggu',
    alasan       text NOT NULL DEFAULT '',
    dibuat_id    text NOT NULL,
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL,
    -- yang terakhir mengganti nama titiknya sesudah dihubungkan; ia juga tidak boleh mengesahkan
    ganti_id     text,
    ganti_nama   text,
    diputus_id   text,
    diputus_nama text,
    diputus_pada timestamptz,
    CONSTRAINT nka_hubungan_isi CHECK ((jenis = 'kode' AND btrim(coalesce(kode_toko, '')) <> '' AND gudang_id IS NULL) OR (jenis = 'gudang' AND kode_toko IS NULL AND gudang_id IS NOT NULL AND gudang_id <> titik_id)),
    CONSTRAINT nka_hubungan_putus CHECK (status IN ('menunggu', 'sah', 'ditolak', 'dilepas') AND (status = 'menunggu') = (diputus_id IS NULL) AND (diputus_id IS NULL) = (diputus_pada IS NULL)
        AND (status NOT IN ('sah', 'ditolak') OR (diputus_id <> dibuat_id AND diputus_id <> coalesce(ganti_id, ''))) AND (status NOT IN ('ditolak', 'dilepas') OR btrim(alasan) <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_nka_hubungan_titik ON nka_hubungan (titik_id, jenis) WHERE status IN ('menunggu', 'sah');
CREATE UNIQUE INDEX IF NOT EXISTS idx_nka_hubungan_kode ON nka_hubungan (kode_toko) WHERE jenis = 'kode' AND status IN ('menunggu', 'sah');
-- Pekerjaan di kantor pusat jaringan toko. principal '' = semua principal.
CREATE TABLE IF NOT EXISTS nka_urusan (
    id             uuid PRIMARY KEY,
    akun_id        uuid NOT NULL REFERENCES nka_akun (id),
    jenis          text NOT NULL,
    principal      text NOT NULL DEFAULT '',
    judul          text NOT NULL,
    barang         text[] NOT NULL DEFAULT '{}',
    pj_id          text NOT NULL,
    pj_nama        text NOT NULL,
    batas          date NOT NULL,
    status         text NOT NULL DEFAULT 'dikerjakan',
    catatan        text NOT NULL DEFAULT '',
    dokumen        text NOT NULL DEFAULT '',
    putus_tanggal  date,
    berlaku_sampai date,
    dibuat_id      text NOT NULL,
    dibuat_nama    text NOT NULL,
    dibuat_pada    timestamptz NOT NULL,
    diubah_pada    timestamptz NOT NULL,
    CONSTRAINT nka_urusan_isi CHECK (btrim(judul) <> '' AND jenis IN ('negosiasi', 'listing', 'kontrak', 'persetujuan') AND status IN ('dikerjakan', 'menunggu', 'disetujui', 'ditolak', 'batal')),
    CONSTRAINT nka_urusan_listing CHECK (jenis <> 'listing' OR (cardinality(barang) > 0 AND principal <> '')),
    CONSTRAINT nka_urusan_putus CHECK ((status IN ('disetujui', 'ditolak', 'batal')) = (putus_tanggal IS NOT NULL) AND (status <> 'disetujui' OR btrim(dokumen) <> '') AND (status <> 'disetujui' OR jenis <> 'kontrak' OR berlaku_sampai IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_nka_urusan ON nka_urusan (akun_id, status);
-- Satu kali cek satu outlet untuk satu principal. Isinya tidak pernah diubah; perbaikan = cek baru.
CREATE TABLE IF NOT EXISTS nka_cek (
    id           uuid PRIMARY KEY,
    titik_id     uuid NOT NULL REFERENCES nka_titik (id),
    principal    text NOT NULL,
    tanggal      date NOT NULL,
    isi          jsonb NOT NULL,
    lat          double precision NOT NULL,
    lng          double precision NOT NULL,
    akurasi      double precision NOT NULL,
    oleh_id      text NOT NULL,
    oleh_nama    text NOT NULL,
    pada         timestamptz NOT NULL,
    CONSTRAINT nka_cek_isi CHECK (btrim(principal) <> '' AND jsonb_typeof(isi) = 'array')
);
CREATE INDEX IF NOT EXISTS idx_nka_cek ON nka_cek (titik_id, principal, tanggal);
DO $nka$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, UPDATE ON nka_akun, nka_titik, nka_hubungan, nka_urusan TO accapi_app;
    GRANT SELECT, INSERT ON nka_cek TO accapi_app;
    REVOKE DELETE, TRUNCATE ON nka_akun, nka_titik, nka_hubungan, nka_urusan, nka_cek FROM accapi_app;
    REVOKE UPDATE ON nka_cek FROM accapi_app;
  END IF;
END $nka$;
RESET lock_timeout;
