-- =====================================================================
-- Operasional manual dan pemulihan (owner 23 Des 2026; Q959-Q979, Q1096-Q1100, Q1142-Q1145).
--
--   kunjungan_susulan : kunjungan tanpa sinyal yang baru sampai sesudah harinya lewat, atau ditolak server hari itu. Bukti dan jam ponsel disimpan
--                       utuh; belum menjadi kunjungan sampai SPV mengesahkan. langkah = kiriman ponsel (urut), hasil = hasil tiap langkah.
--                       lokasi_bebas = izin pengirim saat mengirim; dikerjakan_pada = putusan sedang dijalankan (satu pemeriksa pada satu waktu).
--   insiden_gangguan  : gangguan resmi (tujuh jenis) dengan jam mulai, jam pulih, dan penutupan.
--   dokumen_manual    : satu baris per nomor formulir F01-F20. Nomor dipesan saat dicetak dan tidak pernah dipakai ulang; batal, rusak, dan
--                       hilang tetap tercatat. Jam kejadian terpisah dari jam pencatatan dan jam pemeriksaan.
--
-- EXPAND saja, idempoten. Entri migrate-pg: "pemulihan". Wajib jalan SEBELUM image baru. SESUDAH 0057.
-- =====================================================================
SET lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS kunjungan_susulan (
    id            text PRIMARY KEY,
    sales_code    text NOT NULL,
    cust_code     text NOT NULL,
    cust_name     text NOT NULL,
    principle     text NOT NULL,
    tanggal       date NOT NULL,
    langkah       jsonb NOT NULL,
    sebab         text NOT NULL,
    kejadian_pada timestamptz,
    diterima_pada timestamptz NOT NULL DEFAULT now(),
    dibuat_oleh   text NOT NULL,
    dibuat_nama   text NOT NULL,
    lokasi_bebas  boolean NOT NULL DEFAULT false,
    status        text NOT NULL DEFAULT 'menunggu',
    dikerjakan_pada timestamptz,
    hasil         jsonb,
    catatan       text,
    diputus_oleh  text,
    diputus_nama  text,
    diputus_pada  timestamptz,
    CONSTRAINT kunjungan_susulan_langkah CHECK (jsonb_typeof(langkah) = 'array' AND jsonb_array_length(langkah) BETWEEN 1 AND 30),
    CONSTRAINT kunjungan_susulan_status CHECK (status IN ('menunggu', 'disahkan', 'ditolak')),
    CONSTRAINT kunjungan_susulan_putusan CHECK ((status = 'menunggu') = (diputus_pada IS NULL)),
    CONSTRAINT kunjungan_susulan_pemeriksa CHECK (diputus_oleh IS NULL OR diputus_oleh <> dibuat_oleh)
);
CREATE INDEX IF NOT EXISTS idx_kunjungan_susulan ON kunjungan_susulan (sales_code, tanggal);
CREATE INDEX IF NOT EXISTS idx_kunjungan_susulan_menunggu ON kunjungan_susulan (tanggal) WHERE status = 'menunggu';
CREATE TABLE IF NOT EXISTS insiden_gangguan (
    id           bigserial PRIMARY KEY,
    jenis        text NOT NULL,
    keterangan   text NOT NULL,
    mulai        timestamptz NOT NULL,
    pulih        timestamptz,
    dibuat_oleh  text NOT NULL,
    dibuat_nama  text NOT NULL,
    dibuat_pada  timestamptz NOT NULL DEFAULT now(),
    pulih_oleh   text,
    ditutup_pada timestamptz,
    ditutup_oleh text,
    ditutup_nama text,
    evaluasi     text,
    CONSTRAINT insiden_gangguan_jenis CHECK (jenis IN ('ai', 'internet_sales', 'accapi', 'accurate', 'dms', 'internet_kantor', 'total')),
    CONSTRAINT insiden_gangguan_ket CHECK (char_length(btrim(keterangan)) >= 5),
    CONSTRAINT insiden_gangguan_masa CHECK (pulih IS NULL OR pulih >= mulai),
    CONSTRAINT insiden_gangguan_tutup CHECK (ditutup_pada IS NULL OR (pulih IS NOT NULL AND ditutup_oleh IS NOT NULL AND char_length(btrim(coalesce(evaluasi, ''))) >= 10))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_insiden_berjalan ON insiden_gangguan (jenis) WHERE pulih IS NULL;
CREATE TABLE IF NOT EXISTS dokumen_manual (
    nomor          text PRIMARY KEY,
    formulir       text NOT NULL,
    unit           text NOT NULL,
    dicetak_oleh   text NOT NULL,
    dicetak_nama   text NOT NULL,
    dicetak_pada   timestamptz NOT NULL DEFAULT now(),
    pemegang       text,
    status         text NOT NULL DEFAULT 'dicetak',
    insiden_id     bigint REFERENCES insiden_gangguan (id),
    kejadian_pada  timestamptz,
    pelaku         text,
    cust_code      text,
    cust_name      text,
    referensi      text,
    nilai          numeric(18, 2),
    isi            text,
    foto           text,
    dicatat_oleh   text,
    dicatat_nama   text,
    dicatat_pada   timestamptz,
    hasil_nomor    text,
    catatan        text,
    diperiksa_oleh text,
    diperiksa_nama text,
    diperiksa_pada timestamptz,
    CONSTRAINT dokumen_manual_nomor CHECK (nomor ~ '^MAN-[0-9]{8}-[A-Z0-9]{2,12}-F[0-9]{2}-[0-9]{5}$'),
    CONSTRAINT dokumen_manual_formulir CHECK (formulir ~ '^F(0[1-9]|1[0-9]|20)$'),
    CONSTRAINT dokumen_manual_status CHECK (status IN ('dicetak', 'dicatat', 'tidak_pasti', 'sudah_ada', 'diproses', 'batal', 'rusak', 'hilang')),
    CONSTRAINT dokumen_manual_nilai CHECK (nilai IS NULL OR nilai >= 0),
    CONSTRAINT dokumen_manual_dicatat CHECK (status = 'dicetak' OR (dicatat_oleh IS NOT NULL AND dicatat_pada IS NOT NULL)),
    CONSTRAINT dokumen_manual_selesai CHECK (status NOT IN ('sudah_ada', 'diproses') OR (diperiksa_oleh IS NOT NULL AND diperiksa_pada IS NOT NULL AND hasil_nomor IS NOT NULL)),
    CONSTRAINT dokumen_manual_pemeriksa CHECK (diperiksa_oleh IS NULL OR diperiksa_oleh <> dicatat_oleh)
);
CREATE INDEX IF NOT EXISTS idx_dokumen_manual_insiden ON dokumen_manual (insiden_id, status);
CREATE INDEX IF NOT EXISTS idx_dokumen_manual_dicetak ON dokumen_manual (dicetak_pada DESC);
DO $pm$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
    REVOKE DELETE, TRUNCATE ON kunjungan_susulan, insiden_gangguan, dokumen_manual FROM accapi_app;
    GRANT SELECT, INSERT, UPDATE ON kunjungan_susulan, insiden_gangguan, dokumen_manual TO accapi_app;
    GRANT USAGE, SELECT ON SEQUENCE insiden_gangguan_id_seq TO accapi_app;
  END IF;
END $pm$;
RESET lock_timeout;
