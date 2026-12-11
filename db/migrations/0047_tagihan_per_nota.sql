-- =====================================================================
-- Tagih per nota + Form Tagihan (owner 11 Des 2026).
--
--   ao_control_daily  + tagih_nota jsonb ([{ fakturId, nomor, nominal }]), tagih_cara text (tunai | transfer | giro), tagih_foto_url text
--                       (foto bukti, wajib semua cara), tagih_giro_nomor text, tagih_giro_jatuh_tempo date. Nullable TANPA default (katalog
--                       saja). CHECK ao_control_daily_tagih_bayar NOT VALID: baris lama semuanya NULL.
--   form_tagihan      (baru) satu baris per (tanggal, salesman): Form Tagihan disusun otomatis sekali per hari.
--   form_tagihan_nota (baru) nota di form: snapshot nota + buang (dibuang_pada) + nota fisik kembali (kembali_pada). Tanpa DELETE.
--
-- EXPAND saja. Menjalankan ulang = tanpa perubahan. Entri migrate-pg: "tagihan per nota". Tanpa DATABASE_MIGRATION_URL jalankan berkas
-- ini sebagai owner SEBELUM image.
-- =====================================================================
SET lock_timeout = '5s';
ALTER TABLE IF EXISTS ao_control_daily
    ADD COLUMN IF NOT EXISTS tagih_nota jsonb,
    ADD COLUMN IF NOT EXISTS tagih_cara text,
    ADD COLUMN IF NOT EXISTS tagih_foto_url text,
    ADD COLUMN IF NOT EXISTS tagih_giro_nomor text,
    ADD COLUMN IF NOT EXISTS tagih_giro_jatuh_tempo date;
DO $tpn$ BEGIN
  IF to_regclass('ao_control_daily') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ao_control_daily_tagih_bayar') THEN
    ALTER TABLE ao_control_daily ADD CONSTRAINT ao_control_daily_tagih_bayar CHECK (
      (tagih_cara IS NULL AND tagih_nota IS NULL AND tagih_foto_url IS NULL AND tagih_giro_nomor IS NULL AND tagih_giro_jatuh_tempo IS NULL)
      OR (tagih_status = 'tertagih' AND tagih_cara IN ('tunai', 'transfer', 'giro') AND coalesce(jsonb_typeof(tagih_nota), '') = 'array'
          AND btrim(coalesce(tagih_foto_url, '')) <> ''
          AND (tagih_cara = 'giro') = (tagih_giro_nomor IS NOT NULL AND tagih_giro_jatuh_tempo IS NOT NULL))
    ) NOT VALID;
  END IF;
END $tpn$;
CREATE TABLE IF NOT EXISTS form_tagihan (
    id           bigserial PRIMARY KEY,
    tanggal      date NOT NULL,
    sales_code   text NOT NULL,
    dibuat_pada  timestamptz NOT NULL DEFAULT now(),
    dibuat_oleh  text NOT NULL,
    CONSTRAINT uq_form_tagihan UNIQUE (tanggal, sales_code)
);
CREATE TABLE IF NOT EXISTS form_tagihan_nota (
    form_id         bigint NOT NULL,
    faktur_id       bigint NOT NULL,
    nomor           text NOT NULL,
    cust_code       text NOT NULL,
    cust_name       text,
    principle       text NOT NULL,
    customer_no     text NOT NULL,
    tanggal_faktur  date,
    jatuh_tempo     date,
    nilai           numeric(18,2) NOT NULL,
    sisa            numeric(18,2) NOT NULL,
    sumber          text NOT NULL,
    ditambah_oleh   text,
    dibuang_pada    timestamptz,
    dibuang_oleh    text,
    kembali_pada    timestamptz,
    kembali_oleh    text,
    CONSTRAINT form_tagihan_nota_pkey PRIMARY KEY (form_id, faktur_id),
    CONSTRAINT form_tagihan_nota_form_id_form_tagihan_id_fk FOREIGN KEY (form_id) REFERENCES form_tagihan (id),
    CONSTRAINT form_tagihan_nota_sumber CHECK (sumber IN ('otomatis', 'tambahan'))
);
DO $ftg$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE DELETE, TRUNCATE ON form_tagihan, form_tagihan_nota FROM accapi_app;
    GRANT SELECT, INSERT, UPDATE ON form_tagihan, form_tagihan_nota TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE form_tagihan_id_seq TO accapi_app;
  END IF;
END $ftg$;
RESET lock_timeout;
