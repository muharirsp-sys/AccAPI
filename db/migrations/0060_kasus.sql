-- =====================================================================
-- Kasus antarbagian (P1.5; owner Q12-Q13, Q37-Q53, Q754-Q756, Q1134-Q1137).
--
--   kasus          : satu baris per SEBAB (jenis + kunci unik), jadi sapuan berulang tidak menggandakan tugas; dibuka lagi bila kambuh.
--   kasus_dokumen  : dokumen yang terdampak, statusnya sendiri-sendiri (bermasalah, beres, dikecualikan).
--   kasus_event    : riwayat dan catatan, hanya bertambah.
--   kasus_bantuan  : permintaan bantuan ke divisi lain; penanggung jawab kasus tidak berpindah.
--   kasus_petugas  : petugas resmi per divisi/principal dan penggantinya selama cuti.
--   kasus_sapuan   : tiap pemeriksaan otomatis: aktif atau dijeda (mati sampai kepala bagian menyalakannya, Q841), kapan terakhir berhasil, galatnya.
--
-- EXPAND saja, idempoten. Entri migrate-pg: "kasus". Wajib jalan SEBELUM image baru. SESUDAH 0059.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS kasus (
    id               bigserial PRIMARY KEY,
    nomor            text NOT NULL,
    jenis            text NOT NULL,
    kunci            text NOT NULL,
    judul            text NOT NULL,
    divisi           text NOT NULL,
    principal        text NOT NULL DEFAULT '',
    prioritas        text NOT NULL,
    prioritas_manual boolean NOT NULL DEFAULT false,
    status           text NOT NULL DEFAULT 'terbuka',
    pic_id           text,
    pic_nama         text,
    pic_dipilih      boolean NOT NULL DEFAULT false,
    dibuat_pada      timestamptz NOT NULL,
    dibuka_pada      timestamptz NOT NULL,
    dibuka_ke        integer NOT NULL DEFAULT 1,
    tenggat_respons  timestamptz NOT NULL,
    tenggat_selesai  timestamptz NOT NULL,
    direspons_pada   timestamptz,
    tunggu_pihak     text,
    tunggu_siapa     text,
    tunggu_sejak     timestamptz,
    tindak_lanjut    timestamptz,
    tunggu_internal  integer NOT NULL DEFAULT 0,
    tunggu_eksternal integer NOT NULL DEFAULT 0,
    serah            jsonb,
    eskalasi         smallint NOT NULL DEFAULT 0,
    selesai_pada     timestamptz,
    CONSTRAINT uq_kasus_nomor UNIQUE (nomor),
    CONSTRAINT uq_kasus_sebab UNIQUE (jenis, kunci),
    CONSTRAINT kasus_nomor CHECK (nomor ~ '^KA-[0-9]{4}-[0-9]{5,}$'),
    CONSTRAINT kasus_jenis CHECK (jenis IN ('toko_rute', 'order_ditahan', 'faktur_antrean', 'order_tanpa_faktur', 'pelunasan_tidak_pasti', 'selisih_kasir')),
    CONSTRAINT kasus_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance')),
    CONSTRAINT kasus_prioritas CHECK (prioritas IN ('kritis', 'tinggi', 'normal', 'rendah')),
    CONSTRAINT kasus_status CHECK (status IN ('terbuka', 'dikerjakan', 'menunggu', 'selesai') AND (status = 'selesai') = (selesai_pada IS NOT NULL)),
    CONSTRAINT kasus_pic CHECK ((pic_id IS NULL) = (pic_nama IS NULL) AND (status NOT IN ('dikerjakan', 'menunggu') OR (pic_id IS NOT NULL AND direspons_pada IS NOT NULL))),
    CONSTRAINT kasus_tunggu CHECK ((status = 'menunggu') = (tunggu_sejak IS NOT NULL) AND (tunggu_sejak IS NULL) = (tindak_lanjut IS NULL)
        AND (tunggu_sejak IS NULL) = (tunggu_siapa IS NULL) AND (tunggu_sejak IS NULL) = (tunggu_pihak IS NULL) AND (tunggu_pihak IS NULL OR tunggu_pihak IN ('internal', 'eksternal')))
);
CREATE INDEX IF NOT EXISTS idx_kasus_terbuka ON kasus (jenis) WHERE status <> 'selesai';
CREATE INDEX IF NOT EXISTS idx_kasus_selesai ON kasus (selesai_pada DESC) WHERE status = 'selesai';
CREATE TABLE IF NOT EXISTS kasus_dokumen (
    kasus_id     bigint NOT NULL,
    ref          text NOT NULL,
    label        text NOT NULL,
    rincian      text NOT NULL DEFAULT '',
    tautan       text,
    status       text NOT NULL DEFAULT 'bermasalah',
    muncul_pada  timestamptz NOT NULL,
    kali         integer NOT NULL DEFAULT 1,
    beres_pada   timestamptz,
    pengecualian jsonb,
    CONSTRAINT kasus_dokumen_pk PRIMARY KEY (kasus_id, ref),
    CONSTRAINT kasus_dokumen_kasus_fk FOREIGN KEY (kasus_id) REFERENCES kasus (id),
    CONSTRAINT kasus_dokumen_status CHECK (status IN ('bermasalah', 'beres', 'dikecualikan') AND (status = 'beres') = (beres_pada IS NOT NULL) AND (status = 'dikecualikan') = (pengecualian IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS kasus_event (
    id       bigserial PRIMARY KEY,
    kasus_id bigint NOT NULL,
    jenis    text NOT NULL,
    isi      text NOT NULL DEFAULT '',
    oleh     text NOT NULL,
    nama     text NOT NULL,
    pelaksana text,
    pada     timestamptz NOT NULL,
    CONSTRAINT kasus_event_kasus_fk FOREIGN KEY (kasus_id) REFERENCES kasus (id)
);
CREATE INDEX IF NOT EXISTS idx_kasus_event ON kasus_event (kasus_id, id);
CREATE TABLE IF NOT EXISTS kasus_bantuan (
    id            bigserial PRIMARY KEY,
    kasus_id      bigint NOT NULL,
    divisi        text NOT NULL,
    permintaan    text NOT NULL,
    peminta_id    text NOT NULL,
    peminta_nama  text NOT NULL,
    diminta_pada  timestamptz NOT NULL,
    status        text NOT NULL DEFAULT 'diminta',
    jawaban       text,
    penjawab_id   text,
    penjawab_nama text,
    ditutup_pada  timestamptz,
    CONSTRAINT kasus_bantuan_kasus_fk FOREIGN KEY (kasus_id) REFERENCES kasus (id),
    CONSTRAINT kasus_bantuan_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance')),
    CONSTRAINT kasus_bantuan_status CHECK (status IN ('diminta', 'dijawab', 'tidak_perlu') AND (status = 'diminta') = (ditutup_pada IS NULL)
        AND (status = 'dijawab') = (jawaban IS NOT NULL AND penjawab_id IS NOT NULL) AND (penjawab_id IS NULL OR penjawab_id <> peminta_id))
);
CREATE INDEX IF NOT EXISTS idx_kasus_bantuan ON kasus_bantuan (kasus_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_kasus_bantuan_terbuka ON kasus_bantuan (kasus_id, divisi) WHERE status = 'diminta';
CREATE TABLE IF NOT EXISTS kasus_petugas (
    id               bigserial PRIMARY KEY,
    divisi           text NOT NULL,
    principal        text NOT NULL DEFAULT '',
    user_id          text NOT NULL,
    nama             text NOT NULL,
    pengganti_id     text,
    pengganti_nama   text,
    pengganti_dari   date,
    pengganti_sampai date,
    diubah_oleh      text NOT NULL,
    diubah_nama      text NOT NULL,
    diubah_pada      timestamptz NOT NULL,
    CONSTRAINT uq_kasus_petugas UNIQUE (divisi, principal),
    CONSTRAINT kasus_petugas_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance')),
    CONSTRAINT kasus_petugas_pengganti CHECK ((pengganti_id IS NULL) = (pengganti_dari IS NULL) AND (pengganti_id IS NULL) = (pengganti_sampai IS NULL)
        AND (pengganti_id IS NULL OR (pengganti_id <> user_id AND pengganti_dari <= pengganti_sampai)))
);
CREATE TABLE IF NOT EXISTS kasus_sapuan (
    jenis     text PRIMARY KEY,
    coba_pada timestamptz,
    ok_pada   timestamptz,
    galat     text,
    aktif     boolean NOT NULL DEFAULT false,
    ubah      jsonb
);
DO $ks$ BEGIN
  -- Fungsi milik DDL_K1A.sql; dibuat di sini hanya bila belum ada (tidak menimpa milik role lain).
  IF to_regprocedure('kasir_append_only()') IS NULL THEN
    CREATE FUNCTION kasir_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
        RAISE EXCEPTION 'K1a: % append-only — % ditolak (koreksi = baris baru)', TG_TABLE_NAME, TG_OP
            USING ERRCODE = 'restrict_violation';
    END $fn$;
  END IF;
  CREATE OR REPLACE TRIGGER trg_kasus_event_append_only BEFORE UPDATE OR DELETE ON kasus_event FOR EACH ROW EXECUTE FUNCTION kasir_append_only();
  CREATE OR REPLACE TRIGGER trg_kasus_event_no_truncate BEFORE TRUNCATE ON kasus_event FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only();
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE DELETE, TRUNCATE ON kasus, kasus_dokumen, kasus_event, kasus_bantuan, kasus_sapuan FROM accapi_app;
    REVOKE UPDATE ON kasus_event FROM accapi_app;
    GRANT SELECT, INSERT, UPDATE ON kasus, kasus_dokumen, kasus_bantuan, kasus_petugas, kasus_sapuan TO accapi_app;
    GRANT DELETE ON kasus_petugas TO accapi_app;
    GRANT SELECT, INSERT ON kasus_event TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE kasus_id_seq, kasus_event_id_seq, kasus_bantuan_id_seq, kasus_petugas_id_seq TO accapi_app;
  END IF;
END $ks$;
RESET lock_timeout;
