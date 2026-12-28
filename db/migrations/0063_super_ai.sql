-- =====================================================================
-- SuPer AI (P1.3; owner Q3-Q5, Q15-Q24, Q31, Q425, Q439, Q697, Q744-Q750, Q864-Q911).
--
--   super_ai_percakapan, super_ai_pesan : satu riwayat per akun, bisa dihapus pemiliknya. Pesan menyimpan izin, peran, dan kode Sales yang dipakai jawabannya:
--                                         saat dibaca lagi, semuanya harus masih dimiliki.
--   super_ai_preferensi                 : pilihan per akun DAN peran, hanya tersimpan sesudah dikonfirmasi; bisa dihapus.
--   super_ai_pemakaian                  : token per panggilan (angka saja, tanpa isi), hanya bertambah.
--   super_ai_umpan                      : penilaian dan laporan jawaban keliru yang sengaja dikirim pengguna.
--   super_ai_panduan                    : SOP per versi; yang terbit tidak diubah lagi, perbaikan = versi berikutnya.
--   Kuota dan sakelar fitur             : app_setting kunci 'super_ai'.
--
-- EXPAND saja, idempoten. Entri migrate-pg: "super ai". Wajib jalan SEBELUM image baru. SESUDAH 0062.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS super_ai_percakapan (
    id           uuid PRIMARY KEY,
    user_id      text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    judul        text NOT NULL,
    dibuat_pada  timestamptz NOT NULL DEFAULT now(),
    diubah_pada  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_super_ai_percakapan ON super_ai_percakapan (user_id, diubah_pada DESC);
CREATE TABLE IF NOT EXISTS super_ai_pesan (
    id             bigserial PRIMARY KEY,
    percakapan_id  uuid NOT NULL REFERENCES super_ai_percakapan(id) ON DELETE CASCADE,
    dari           text NOT NULL,
    isi            text NOT NULL,
    jawaban        jsonb,
    keahlian       text NOT NULL DEFAULT '',
    halaman        text NOT NULL DEFAULT '/',
    peran          text NOT NULL DEFAULT '',
    izin           text[] NOT NULL DEFAULT '{}',
    cakupan        text[] NOT NULL DEFAULT '{}',
    pada           timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT super_ai_pesan_isi CHECK (dari IN ('saya', 'ai') AND (dari = 'ai') = (jawaban IS NOT NULL) AND char_length(isi) BETWEEN 1 AND 4000)
);
CREATE INDEX IF NOT EXISTS idx_super_ai_pesan ON super_ai_pesan (percakapan_id, id);
CREATE TABLE IF NOT EXISTS super_ai_preferensi (
    user_id     text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    peran       text NOT NULL,
    kunci       text NOT NULL,
    nilai       text NOT NULL,
    status      text NOT NULL,
    diubah_pada timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, peran, kunci),
    CONSTRAINT super_ai_preferensi_status CHECK (status IN ('aktif', 'diabaikan'))
);
CREATE TABLE IF NOT EXISTS super_ai_pemakaian (
    id       bigserial PRIMARY KEY,
    pada     timestamptz NOT NULL DEFAULT now(),
    fitur    text NOT NULL,
    keahlian text NOT NULL DEFAULT '',
    user_id  text NOT NULL,
    peran    text NOT NULL DEFAULT '',
    hasil    text NOT NULL,
    masuk    integer NOT NULL DEFAULT 0,
    keluar   integer NOT NULL DEFAULT 0,
    ms       integer NOT NULL DEFAULT 0,
    CONSTRAINT super_ai_pemakaian_isi CHECK (masuk >= 0 AND keluar >= 0 AND ms >= 0 AND fitur IN ('saran', 'asisten', 'diagnosis')
        AND hasil IN ('ai', 'ditolak', 'gagal', 'ditahan', 'sibuk', 'mati', 'kuota', 'batas_akun'))
);
CREATE INDEX IF NOT EXISTS idx_super_ai_pemakaian ON super_ai_pemakaian (pada);
CREATE INDEX IF NOT EXISTS idx_super_ai_pemakaian_akun ON super_ai_pemakaian (user_id, pada);
CREATE TABLE IF NOT EXISTS super_ai_umpan (
    id           bigserial PRIMARY KEY,
    pada         timestamptz NOT NULL DEFAULT now(),
    user_id      text NOT NULL,
    nama         text NOT NULL,
    nilai        text NOT NULL,
    keahlian     text NOT NULL DEFAULT '',
    pertanyaan   text NOT NULL DEFAULT '',
    jawaban      text NOT NULL DEFAULT '',
    catatan      text NOT NULL DEFAULT '',
    status       text NOT NULL DEFAULT 'tercatat',
    ditutup_nama text,
    ditutup_pada timestamptz,
    hasil        text,
    CONSTRAINT super_ai_umpan_isi CHECK (nilai IN ('bermanfaat', 'sudah_tahu', 'keliru', 'data_kurang', 'kedaluwarsa', 'belum_ada') AND status IN ('tercatat', 'menunggu', 'selesai')
        AND (status = 'tercatat') = (nilai IN ('bermanfaat', 'sudah_tahu')) AND (status = 'selesai') = (ditutup_pada IS NOT NULL AND ditutup_nama IS NOT NULL AND hasil IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_super_ai_umpan ON super_ai_umpan (status, id DESC);
CREATE TABLE IF NOT EXISTS super_ai_panduan (
    id             bigserial PRIMARY KEY,
    kode           text NOT NULL,
    versi          integer NOT NULL,
    judul          text NOT NULL,
    bagian         text NOT NULL,
    isi            text NOT NULL,
    berlaku_mulai  date NOT NULL,
    berlaku_sampai date,
    boleh_ai       boolean NOT NULL DEFAULT false,
    status         text NOT NULL DEFAULT 'draf',
    dibuat_nama    text NOT NULL,
    dibuat_pada    timestamptz NOT NULL DEFAULT now(),
    disahkan_nama  text,
    disahkan_pada  timestamptz,
    CONSTRAINT uq_super_ai_panduan UNIQUE (kode, versi),
    CONSTRAINT super_ai_panduan_isi CHECK (versi >= 1 AND status IN ('draf', 'terbit', 'dicabut') AND (status = 'draf') = (disahkan_pada IS NULL) AND (disahkan_pada IS NULL) = (disahkan_nama IS NULL)
        AND (berlaku_sampai IS NULL OR berlaku_sampai >= berlaku_mulai) AND char_length(isi) BETWEEN 1 AND 8000)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_super_ai_panduan_draf ON super_ai_panduan (kode) WHERE status = 'draf';
DO $sa$ BEGIN
  -- Fungsi milik DDL_K1A.sql; dibuat di sini hanya bila belum ada (tidak menimpa milik role lain).
  IF to_regprocedure('kasir_append_only()') IS NULL THEN
    CREATE FUNCTION kasir_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
        RAISE EXCEPTION 'K1a: % append-only — % ditolak (koreksi = baris baru)', TG_TABLE_NAME, TG_OP
            USING ERRCODE = 'restrict_violation';
    END $fn$;
  END IF;
  CREATE OR REPLACE TRIGGER trg_super_ai_pemakaian_append_only BEFORE UPDATE OR DELETE ON super_ai_pemakaian FOR EACH ROW EXECUTE FUNCTION kasir_append_only();
  CREATE OR REPLACE TRIGGER trg_super_ai_pemakaian_no_truncate BEFORE TRUNCATE ON super_ai_pemakaian FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only();
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON super_ai_pemakaian FROM accapi_app;
    REVOKE DELETE, TRUNCATE ON super_ai_umpan, super_ai_panduan FROM accapi_app;
    REVOKE TRUNCATE ON super_ai_percakapan, super_ai_pesan, super_ai_preferensi FROM accapi_app;
    GRANT SELECT, INSERT ON super_ai_pemakaian TO accapi_app;
    GRANT SELECT, INSERT, UPDATE ON super_ai_umpan, super_ai_panduan TO accapi_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON super_ai_percakapan, super_ai_pesan, super_ai_preferensi TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE super_ai_pesan_id_seq, super_ai_pemakaian_id_seq, super_ai_umpan_id_seq, super_ai_panduan_id_seq TO accapi_app;
  END IF;
END $sa$;
RESET lock_timeout;
