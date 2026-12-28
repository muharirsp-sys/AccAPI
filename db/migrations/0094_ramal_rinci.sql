-- 0094: perkiraan penjualan sampai principal, kategori, barang, toko, dan kota (Q324). EXPAND saja, idempoten.
-- Kembaran: scripts/migrate-pg.mjs. Diisi ulang utuh tiap malam oleh lib/manajemen/rinci; nilai NULL = belum cukup sering terjual untuk diperkirakan.
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS ramal_rinci (
    bulan         text NOT NULL,
    tingkat       text NOT NULL,
    kunci         text NOT NULL,
    nama          text NOT NULL,
    nilai         numeric(18, 2),
    rendah        numeric(18, 2),
    tinggi        numeric(18, 2),
    berjalan      numeric(18, 2) NOT NULL,
    rata          numeric(18, 2) NOT NULL,
    hari_jual     integer NOT NULL,
    dasar         date NOT NULL,
    dihitung_pada timestamptz NOT NULL,
    CONSTRAINT ramal_rinci_pkey PRIMARY KEY (bulan, tingkat, kunci),
    CONSTRAINT ramal_rinci_isi CHECK (tingkat IN ('principal', 'kategori', 'barang', 'toko', 'kota') AND num_nonnulls(nilai, rendah, tinggi) IN (0, 3) AND (nilai IS NULL OR rendah <= nilai AND nilai <= tinggi))
);
DO $rinci$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    GRANT SELECT, INSERT, DELETE ON ramal_rinci TO accapi_app;
    REVOKE UPDATE, TRUNCATE ON ramal_rinci FROM accapi_app;
  END IF;
END $rinci$;
RESET lock_timeout;
