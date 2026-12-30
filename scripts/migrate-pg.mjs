// Tujuan: Migrasi Postgres yang ADITIF dan idempoten, dijalankan otomatis saat container start.
// Caller: Dockerfile.frontend CMD, sebelum `node server.js`. Bisa juga `node scripts/migrate-pg.mjs`.
// Dependensi: pg (sudah dependency runtime lewat lib/db).
// Main Functions: jalankan daftar DDL berurutan, laporkan yang berubah.
// Side Effects: DDL pada database di DATABASE_URL.
//
// Kenapa ada: skema Postgres dibuat lewat `drizzle-kit push` saat cutover D4, dan sejak itu
// setiap kolom baru jadi langkah manual `docker exec ... psql` di VPS yang gampang terlewat —
// kode sudah ter-deploy sementara kolomnya belum ada, dan errornya baru muncul saat dipakai.
// File ini menutup celah itu untuk perubahan yang aman diulang.
//
// ATURAN ISI DAFTAR — hanya perubahan yang aman dijalankan berkali-kali dan tidak bisa
// menghilangkan data:
//   BOLEH : ADD COLUMN IF NOT EXISTS, CREATE INDEX IF NOT EXISTS, CREATE TABLE IF NOT EXISTS
//   JANGAN: DROP apa pun, ALTER TYPE, NOT NULL pada tabel berisi, UPDATE/DELETE data.
// Yang tidak boleh di sini tetap lewat DDL manual di docs/handover/ supaya ada yang menekan
// tombolnya secara sadar dan bisa memeriksa hasilnya baris per baris.

import { pathToFileURL } from "node:url";
import { Pool } from "pg";

// Diekspor agar uji Postgres (lib/invoice-outbox-event.test.ts) menjalankan SQL entri yang SAMA
// persis; eksekusi hanya bila berkas ini dijalankan langsung (`node scripts/migrate-pg.mjs`).
/** @type {{ nama: string, sudahAda: string, sql: string }[]} */
export const migrations = [
  {
    // 2026-08-29. Deteksi kandidat "Gabung Kode Sales" hanya bisa membaca nama dari
    // sales_targets, jadi kode yang punya penjualan tapi belum punya target sampai ke sana
    // sebagai kode telanjang dan pasangan satu-orang-dua-rute tidak pernah terbentuk.
    // Kasus nyata: target BASRI YUSUF di M-BSR, penjualannya di M-BSR2.
    nama: "sales_daily_progress.sales_name",
    sudahAda: `SELECT 1 FROM information_schema.columns
               WHERE table_name = 'sales_daily_progress' AND column_name = 'sales_name'`,
    sql: "ALTER TABLE sales_daily_progress ADD COLUMN IF NOT EXISTS sales_name TEXT",
  },
  {
    // 2026-08-31. Tabel penyimpanan rekonsiliasi (db/migrations/0001_reconciliation_storage.sql)
    // dibuat setelah cutover D4 lewat `drizzle-kit push` yang tidak pernah kena prod, jadi
    // GET /api/reconciliation/{mappings,history} error `relation ... does not exist`.
    // Versi IF NOT EXISTS ini menutup celahnya secara idempoten saat container start.
    nama: "reconciliation storage",
    sudahAda: `SELECT 1 FROM information_schema.tables
               WHERE table_name IN ('reconciliation_mapping_version', 'reconciliation_run')
               GROUP BY 1 HAVING count(*) = 2`,
    sql: `
      CREATE TABLE IF NOT EXISTS reconciliation_mapping_version (
          id text PRIMARY KEY,
          division text NOT NULL CHECK (division IN ('sales', 'purchases', 'returns')),
          principal_code text NOT NULL,
          version integer NOT NULL CHECK (version > 0),
          original_name text NOT NULL,
          mime_type text NOT NULL,
          byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 10485760),
          sha256 text NOT NULL CHECK (length(sha256) = 64),
          workbook bytea NOT NULL,
          uploaded_by text NOT NULL,
          uploaded_by_name text NOT NULL,
          uploaded_by_email text NOT NULL,
          is_active boolean NOT NULL DEFAULT true,
          created_at timestamp NOT NULL,
          UNIQUE (division, principal_code, version)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS reconciliation_mapping_version_active_idx
          ON reconciliation_mapping_version (division, principal_code)
          WHERE is_active = true;
      CREATE INDEX IF NOT EXISTS reconciliation_mapping_version_lookup_idx
          ON reconciliation_mapping_version (division, principal_code, created_at);
      CREATE TABLE IF NOT EXISTS reconciliation_run (
          id text PRIMARY KEY,
          division text NOT NULL CHECK (division IN ('sales', 'purchases', 'returns')),
          principal_code text NOT NULL,
          mapping_version_id text NOT NULL REFERENCES reconciliation_mapping_version(id) ON DELETE RESTRICT,
          status text NOT NULL CHECK (status IN ('processing', 'success', 'failed')),
          uploaded_by text NOT NULL,
          uploaded_by_name text NOT NULL,
          uploaded_by_email text NOT NULL,
          input_files jsonb NOT NULL,
          summary jsonb,
          issues jsonb,
          error text,
          duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
          started_at timestamp NOT NULL,
          finished_at timestamp
      );
      CREATE INDEX IF NOT EXISTS reconciliation_run_lookup_idx
          ON reconciliation_run (division, principal_code, started_at);
      CREATE INDEX IF NOT EXISTS reconciliation_run_uploader_idx
          ON reconciliation_run (uploaded_by, started_at);
      CREATE INDEX IF NOT EXISTS reconciliation_run_mapping_version_idx
          ON reconciliation_run (mapping_version_id);
    `,
  },
  {
    // 2026-09-17. Modul Master Barang akhirnya tersambung (PR #79). Tanpa entri ini tabelnya
    // TIDAK PERNAH dibuat di produksi: `db/migrations/*.sql` bukan yang dibaca runner ini,
    // dan skema Postgres dibuat lewat `drizzle-kit push` yang tidak ikut deploy. Halaman
    // /master-barang akan gagal saat dibuka, dan modul ini prasyarat untuk membuat master
    // principal baru -- lihat db/migrations/0019_master_barang.sql untuk penjelasan bentuknya.
    nama: "master_barang (+source, +audit)",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_name = 'master_barang'`,
    sql: `
      CREATE TABLE IF NOT EXISTS master_barang (
          id                  text PRIMARY KEY,
          principle_code      text NOT NULL,
          principle_name      text NOT NULL,
          principle_name_norm text NOT NULL,
          status              text NOT NULL DEFAULT 'draft',
          revision            integer NOT NULL DEFAULT 1,
          revision_hash       text NOT NULL DEFAULT '',
          source_items        jsonb NOT NULL DEFAULT '[]'::jsonb,
          codebook            jsonb NOT NULL DEFAULT '[]'::jsonb,
          form_rows           jsonb NOT NULL DEFAULT '[]'::jsonb,
          qc                  jsonb NOT NULL DEFAULT '{}'::jsonb,
          confirmation_state  jsonb NOT NULL DEFAULT '{}'::jsonb,
          legacy_file_name    text,
          created_by          text NOT NULL,
          created_at          timestamp NOT NULL,
          updated_at          timestamp NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_master_barang_principle_norm ON master_barang (principle_name_norm);
      CREATE INDEX IF NOT EXISTS idx_master_barang_updated_at ON master_barang (updated_at);
      CREATE UNIQUE INDEX IF NOT EXISTS uidx_master_barang_legacy_file ON master_barang (legacy_file_name);

      CREATE TABLE IF NOT EXISTS master_barang_source (
          id           text PRIMARY KEY,
          master_id    text NOT NULL REFERENCES master_barang(id) ON DELETE CASCADE,
          file_name    text NOT NULL,
          mime_type    text NOT NULL,
          file_size    integer NOT NULL,
          sha256       text NOT NULL,
          storage_path text NOT NULL,
          source_kind  text NOT NULL,
          extraction   jsonb NOT NULL DEFAULT '{}'::jsonb,
          created_by   text NOT NULL,
          created_at   timestamp NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_master_barang_source_master_created ON master_barang_source (master_id, created_at);
      CREATE UNIQUE INDEX IF NOT EXISTS uidx_master_barang_source_sha ON master_barang_source (master_id, sha256);

      CREATE TABLE IF NOT EXISTS master_barang_audit (
          id         text PRIMARY KEY,
          master_id  text NOT NULL REFERENCES master_barang(id) ON DELETE CASCADE,
          actor_id   text NOT NULL,
          action     text NOT NULL,
          detail     jsonb NOT NULL DEFAULT '{}'::jsonb,
          created_at timestamp NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_master_barang_audit_master_created ON master_barang_audit (master_id, created_at);
    `,
  },
  {
    // 2026-09-24. Menu Normalisasi Diskon: keputusan pengguna atas potongan tak bertuan pada
    // faktur Accurate yang dibuat di luar web. Lihat db/migrations/0022_discount_normalization.sql.
    nama: "discount_normalization",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_name = 'discount_normalization'`,
    sql: `
      CREATE TABLE IF NOT EXISTS discount_normalization (
          line_key    text NOT NULL,
          positions   text NOT NULL,
          bucket      text NOT NULL CHECK (bucket IN ('principal', 'distributor')),
          amount      numeric(18,2) NOT NULL,
          percent     numeric(9,4) NOT NULL DEFAULT 0,
          invoice_no  text NOT NULL DEFAULT '',
          invoice_id  text NOT NULL DEFAULT '',
          trans_date  date,
          customer_no text NOT NULL DEFAULT '',
          item_code   text NOT NULL DEFAULT '',
          note        text NOT NULL DEFAULT '',
          decided_by  text NOT NULL DEFAULT '',
          decided_at  timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (line_key, positions)
      );
      CREATE INDEX IF NOT EXISTS idx_discount_normalization_date ON discount_normalization (trans_date);
    `,
  },
  {
    // 2026-09-25. Aturan "hanya PO pertama" (surat listing BP2609008707). Lihat
    // db/migrations/0023_promo_rule_first_po.sql. ADD COLUMN dengan DEFAULT: baris lama terisi
    // false seketika, jadi NOT NULL-nya aman pada tabel berisi (bukan SET NOT NULL belakangan).
    nama: "promo_rule.first_po",
    sudahAda: `SELECT 1 FROM information_schema.columns
               WHERE table_name = 'promo_rule' AND column_name = 'first_po'`,
    sql: "ALTER TABLE promo_rule ADD COLUMN IF NOT EXISTS first_po boolean NOT NULL DEFAULT false",
  },
  {
    // 2026-09-28. Penjelasan selisih verifikasi balik (sales diganti / isi dikoreksi saat
    // pengiriman). Lihat db/migrations/0024_invoice_verify_note.sql.
    nama: "invoice_verify_note",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_name = 'invoice_verify_note'`,
    sql: `
      CREATE TABLE IF NOT EXISTS invoice_verify_note (
          order_id   text NOT NULL,
          jenis      text NOT NULL CHECK (jenis IN ('sales', 'isi')),
          sidik      text NOT NULL,
          note       text NOT NULL DEFAULT '',
          decided_by text NOT NULL DEFAULT '',
          decided_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (order_id, jenis)
      );
    `,
  },
  {
    // 2026-10-01. Normalisasi Diskon wajib menyebut aturan promo dasarnya. Kolom NULL-able:
    // baris lama tetap ada, tetapi rekap tidak memakainya. Lihat db/migrations/0025_discount_normalization_rule.sql.
    nama: "discount_normalization.promo_rule_id",
    sudahAda: `SELECT 1 FROM information_schema.columns
               WHERE table_name = 'discount_normalization' AND column_name = 'promo_rule_id'`,
    sql: "ALTER TABLE discount_normalization ADD COLUMN IF NOT EXISTS promo_rule_id bigint",
  },
  {
    // 2026-10-02. Rujukan utama keputusan normalisasi = kunci alami aturan, bukan id: impor
    // Summary/Excel mengganti id aturan. Lihat db/migrations/0025_discount_normalization_rule.sql.
    nama: "discount_normalization.promo_rule_key",
    sudahAda: `SELECT 1 FROM information_schema.columns
               WHERE table_name = 'discount_normalization' AND column_name = 'promo_rule_key'`,
    sql: "ALTER TABLE discount_normalization ADD COLUMN IF NOT EXISTS promo_rule_key text",
  },
  {
    // 2026-10-08. Templat No Claim per principal yang diubah dari bawaan kode (S4b).
    // Lihat db/migrations/0026_no_claim_template.sql.
    nama: "no_claim_template",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_name = 'no_claim_template'`,
    sql: `
      CREATE TABLE IF NOT EXISTS no_claim_template (
          principle_code text NOT NULL,
          variant_key    text NOT NULL DEFAULT '',
          label          text NOT NULL,
          pattern        text NOT NULL,
          pad_width      integer,
          sequence_type  text NOT NULL DEFAULT 'number' CHECK (sequence_type IN ('number', 'text', 'roman')),
          updated_by     text,
          updated_at     timestamp NOT NULL,
          PRIMARY KEY (principle_code, variant_key)
      );
    `,
  },
  {
    // 2026-10-08. Jejak ubah/kembalikan templat No Claim (nilai lama -> baru + pelaku).
    nama: "no_claim_template_log",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_name = 'no_claim_template_log'`,
    sql: `
      CREATE TABLE IF NOT EXISTS no_claim_template_log (
          id             bigserial PRIMARY KEY,
          principle_code text NOT NULL,
          variant_key    text NOT NULL DEFAULT '',
          action         text NOT NULL CHECK (action IN ('set', 'reset')),
          before         jsonb,
          after          jsonb,
          actor          text,
          created_at     timestamp NOT NULL
      );
    `,
  },
  {
    // 2026-09-29 (AM-014 / C.12, DRAFT — zona Accurate write, butuh review manusia). Klaim
    // attempt tulis Accurate SEBELUM kirim: satu attempt hidup per operation × subject lewat
    // unique partial index, sehingga reload / dua tab / dua user tidak bisa mengirim dua kali.
    // Role aplikasi butuh SELECT/INSERT/UPDATE (default privileges runbook L1g — cek sebelum deploy).
    // 2026-10-08 (C14, owner): langsung BENTUK FINAL ADR-004 rev 3.1 rilis A — produksi belum punya tabel ini,
    // jadi ini pembuatan pertama (generasi + reopen_id + CHECK, UNIQUE identitas, index hidup per generasi).
    // DB evaluasi berdefinisi lama (index 2 kolom) TIDAK diubah di sini: docs/handover/DDL_ADR004.sql dulu (tukar index).
    nama: "accurate_write_attempt",
    // Cek INDEX, bukan tabel: tabel tanpa unique partial index = klaim ganda diam-diam.
    sudahAda: `SELECT 1 FROM pg_indexes WHERE indexname = 'uq_accurate_write_attempt_live'`,
    sql: `
      CREATE TABLE IF NOT EXISTS accurate_write_attempt (
          id              text PRIMARY KEY,
          operation       text NOT NULL,
          subject_key     text NOT NULL,
          client_ref      text NOT NULL DEFAULT '',
          target_db_id    text NOT NULL,
          payload_hash    text NOT NULL,
          actor           text NOT NULL,
          state           text NOT NULL,
          outcome         jsonb NOT NULL DEFAULT '{}'::jsonb,
          accurate_id     text NOT NULL DEFAULT '',
          accurate_number text NOT NULL DEFAULT '',
          resolution      jsonb,
          generation      integer NOT NULL DEFAULT 0,
          reopen_id       text,
          created_at      timestamptz NOT NULL DEFAULT now(),
          updated_at      timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT uq_accurate_write_attempt_identity UNIQUE (id, operation, subject_key, generation, target_db_id),
          CONSTRAINT accurate_write_attempt_state
              CHECK (state IN ('sending', 'posted', 'rejected', 'unknown', 'not_sent', 'resolved_absent')),
          CONSTRAINT accurate_write_attempt_generation CHECK (generation >= 0),
          CONSTRAINT accurate_write_attempt_reopen_gen CHECK ((generation = 0) = (reopen_id IS NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_accurate_write_attempt_live
          ON accurate_write_attempt (operation, subject_key, generation)
          WHERE state IN ('sending', 'posted', 'unknown');
    `,
  },
  {
    // 2026-10-08 (C14, ADR-004 rev 3.1 rilis A): catatan reopen immutable untuk repost D-15. Tabel saja — tidak ada
    // route yang menulisnya sampai rilis B. FK ke kunci identitas attempt INLINE (operasi yang diizinkan berkas ini).
    // FK balik attempt->reopen (melingkar), trigger immutability & REVOKE = docs/handover/DDL_ADR004.sql (IT Support saat deploy, O5), BUKAN di sini.
    nama: "accurate_write_attempt_reopen",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_name = 'accurate_write_attempt_reopen'`,
    sql: `
      CREATE TABLE IF NOT EXISTS accurate_write_attempt_reopen (
          id                  text PRIMARY KEY,
          operation           text NOT NULL,
          subject_key         text NOT NULL,
          from_attempt_id     text NOT NULL,
          target_db_id        text NOT NULL,
          actor               text NOT NULL,
          from_generation     integer NOT NULL,
          to_generation       integer NOT NULL,
          old_accurate_id     text NOT NULL DEFAULT '',
          old_accurate_number text NOT NULL DEFAULT '',
          reason              text NOT NULL,
          checked_source      text NOT NULL,
          verification        jsonb NOT NULL,
          created_at          timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT uq_accurate_write_attempt_reopen_generation UNIQUE (operation, subject_key, to_generation),
          CONSTRAINT uq_accurate_write_attempt_reopen_from UNIQUE (from_attempt_id),
          CONSTRAINT uq_accurate_write_attempt_reopen_identity UNIQUE (id, operation, subject_key, to_generation, target_db_id),
          CONSTRAINT fk_accurate_write_attempt_reopen_from
              FOREIGN KEY (from_attempt_id, operation, subject_key, from_generation, target_db_id)
              REFERENCES accurate_write_attempt (id, operation, subject_key, generation, target_db_id),
          CONSTRAINT accurate_write_attempt_reopen_from_generation CHECK (from_generation >= 0),
          CONSTRAINT accurate_write_attempt_reopen_to_generation CHECK (to_generation = from_generation + 1),
          CONSTRAINT accurate_write_attempt_reopen_old_ref CHECK (old_accurate_id <> '' OR old_accurate_number <> ''),
          CONSTRAINT accurate_write_attempt_reopen_reason CHECK (length(btrim(reason)) >= 15),
          CONSTRAINT accurate_write_attempt_reopen_checked_source CHECK (btrim(checked_source) <> ''),
          -- coalesce: tanpa itu '{}' lolos (CHECK bernilai NULL).
          CONSTRAINT accurate_write_attempt_reopen_verification
              CHECK (coalesce(verification->>'method', '') IN ('manual_attestation', 'provider_readback'))
      );
    `,
  },
  {
    // 2026-09-30 (AM-050 + AM-052, keputusan owner D-18; DRAFT — zona idempotency, butuh review manusia).
    // EXPAND saja: kolom nullable pemilik lock + tabel jejak override. Tanpa backfill, tanpa drop.
    // idempotency_log dibuat drizzle-kit push (tidak ada migrasi repo) — ALTER memakai IF NOT EXISTS.
    // Role aplikasi butuh SELECT/INSERT/UPDATE pada idempotency_override (runbook L1g).
    nama: "idempotency_lock_owner_override",
    sudahAda: `SELECT 1 FROM information_schema.columns c
               JOIN information_schema.tables t ON t.table_name = 'idempotency_override' AND t.table_schema = 'public'
               WHERE c.table_name = 'idempotency_log' AND c.column_name = 'lockedBy'`,
    sql: `
      ALTER TABLE idempotency_log ADD COLUMN IF NOT EXISTS "lockId" text;
      ALTER TABLE idempotency_log ADD COLUMN IF NOT EXISTS "lockedBy" text;
      CREATE TABLE IF NOT EXISTS idempotency_override (
          id              text PRIMARY KEY,
          lock_id         text NOT NULL,
          key             text NOT NULL,
          actor           text NOT NULL,
          reason          text NOT NULL,
          block_reason    text NOT NULL,
          previous_status text,
          action          text NOT NULL CONSTRAINT idempotency_override_action
                          CHECK (action IN ('takeover', 'resend_success', 'allow_duplicate')),
          consumed_at     timestamptz,
          created_at      timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_idempotency_override_lock_key ON idempotency_override (lock_id, key);
    `,
  },
  {
    // 2026-09-30 (review e641e571 LOW): guard /api/proxy mencari idempotency_log per lockId.
    nama: "idempotency_log_lock_index",
    sudahAda: `SELECT 1 FROM pg_indexes WHERE indexname = 'idx_idempotency_log_lock'`,
    sql: `CREATE INDEX IF NOT EXISTS idx_idempotency_log_lock ON idempotency_log ("lockId");`,
  },
  {
    // 2026-10-10 (S6e-2 butir 2 & 5, keputusan orkestrator; DRAFT — zona idempotensi, butuh review manusia).
    // EXPAND saja: kolom nullable database Accurate di lock (baris lama NULL = "tidak tercatat") + tabel jejak Selesaikan.
    // Trigger anti-ubah + REVOKE UPDATE/DELETE/TRUNCATE = docs/handover/DDL_S6E2.sql (IT Support saat deploy), BUKAN di sini.
    // Role aplikasi butuh SELECT/INSERT pada idempotency_resolution (runbook L1g).
    nama: "idempotency_s6e2",
    sudahAda: `SELECT 1 FROM information_schema.columns c
               JOIN information_schema.tables t ON t.table_name = 'idempotency_resolution' AND t.table_schema = 'public'
               WHERE c.table_name = 'idempotency_log' AND c.column_name = 'databaseId'`,
    sql: `
      ALTER TABLE idempotency_log ADD COLUMN IF NOT EXISTS "databaseId" text;
      CREATE TABLE IF NOT EXISTS idempotency_resolution (
          id              text PRIMARY KEY,
          key             text NOT NULL,
          lock_id         text,
          previous_status text NOT NULL,
          decision        text NOT NULL,
          accurate_number text,
          database_id     text NOT NULL,
          checked_source  text NOT NULL,
          reason          text NOT NULL,
          actor           text NOT NULL,
          created_at      timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT idempotency_resolution_decision CHECK (decision IN ('terposting', 'tidak_ada')),
          CONSTRAINT idempotency_resolution_reason CHECK (char_length(btrim(reason)) >= 15),
          CONSTRAINT idempotency_resolution_number CHECK (decision <> 'terposting' OR coalesce(btrim(accurate_number), '') <> ''),
          CONSTRAINT idempotency_resolution_source CHECK (btrim(checked_source) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_idempotency_resolution_key ON idempotency_resolution (key);
    `,
  },
  {
    // 2026-10-11 (S6e-2a tinjauan B2; DRAFT — zona idempotensi, butuh review manusia). EXPAND: database Accurate lock juga
    // di override (lock yang hanya berisi override resend_success tidak punya baris idempotency_log). NULL = override lama
    // = "tidak tercatat" (proxy menolak). Entri TERPISAH dari `idempotency_s6e2` agar `sudahAda` entri itu tetap benar
    // untuk DB yang sudah menjalankannya; tabel idempotency_override dibuat entri `idempotency_lock_owner_override`.
    nama: "idempotency_override_database",
    sudahAda: `SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'idempotency_override' AND column_name = 'database_id'`,
    sql: `ALTER TABLE idempotency_override ADD COLUMN IF NOT EXISTS database_id text;`,
  },
  {
    // 2026-10-09 (S6-0d BL-17 + R6; DRAFT — zona Accurate write/idempotensi, butuh review manusia).
    // Riwayat antrean faktur APPEND-ONLY: satu baris per aksi/percobaan (antre, kirim + status HTTP
    // + potongan jawaban, buang, antre ulang, selesaikan, sapu). TANPA FK ke invoice_outbox —
    // Buang = DELETE baris antrean dan riwayatnya harus bertahan. invoice_outbox sendiri dipasang
    // manual (db/migrations/0004) dan tidak dibutuhkan untuk membuat tabel ini.
    // Role aplikasi butuh SELECT/INSERT + USAGE sequence (runbook L1g). Trigger anti-ubah + REVOKE
    // UPDATE/DELETE/TRUNCATE + E5 (data lama dikunci tidak pasti = UPDATE data, dilarang di berkas
    // ini) = docs/handover/DDL_OUTBOX_EVENT.sql (manual, IT Support saat deploy), BUKAN di sini.
    nama: "invoice_outbox_event",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_name = 'invoice_outbox_event'`,
    sql: `
      CREATE TABLE IF NOT EXISTS invoice_outbox_event (
          id               bigserial PRIMARY KEY,
          order_id         text NOT NULL,
          jenis            text NOT NULL,
          state_from       text,
          state_to         text,
          actor            text NOT NULL DEFAULT '',
          http_status      integer,
          response_excerpt text NOT NULL DEFAULT '',
          error_code       text NOT NULL DEFAULT '',
          reason           text NOT NULL DEFAULT '',
          detail           jsonb,
          created_at       timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT invoice_outbox_event_jenis CHECK (jenis IN
              ('antre', 'kirim', 'posted', 'rejected', 'unknown', 'buang', 'antre_ulang', 'selesaikan', 'sapu')),
          CONSTRAINT invoice_outbox_event_excerpt CHECK (length(response_excerpt) <= 500)
      );
      CREATE INDEX IF NOT EXISTS idx_invoice_outbox_event_order ON invoice_outbox_event (order_id, created_at);
    `,
  },
  {
    // 2026-10-11 (S7-0 BL-64, owner 11 Okt: tabel resmi + alias; KINO NON FOOD / Forisa MT-GT / Heinz HZ-BS = VARIAN satu
    // principal; DRAFT — zona skema, butuh review manusia). Tabel saja: TANPA benih (S7-2 membuat laporan matched/ambiguous
    // dulu), tanpa pembaca. Lihat db/migrations/0027_principal.sql. Unik kode & alias = indeks terpisah agar entri ini bisa
    // melengkapi tabel yang ada tanpa indeksnya; sudahAda memeriksa SEMUA indeks (PK tersirat = tabel ada) + kolom bentuk baru.
    // Putaran tinjauan (B-SEDANG-1): alias ber-PK id + unik parsial per kelompok jenis; bentuk 893f8cbf -> DO $guard$ menolak.
    // (B-SEDANG-2): principal_variant.name + is_active lewat ADD COLUMN IF NOT EXISTS (aditif, DB lama ikut lengkap).
    // (B-SEDANG-3): trigger "principal.code tetap" TIDAK di sini (pola repo: trigger/REVOKE = DDL manual) — ada di
    // docs/handover/DDL_S7_0.sql; jalur DATABASE_MIGRATION_URL saja = tanpa trigger & GRANT, jadi DDL tetap wajib dijalankan.
    nama: "principal (+variant, +alias)",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_indexes WHERE schemaname = current_schema() AND indexname IN
                   ('uq_principal_code', 'principal_variant_pkey', 'principal_alias_pkey', 'idx_principal_alias_principal',
                    'uq_principal_alias_kode_mb', 'uq_principal_alias_nama')) = 6
               AND (SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema()
                   AND (table_name, column_name) IN (('principal_alias', 'id'), ('principal_variant', 'name'),
                                                     ('principal_variant', 'is_active'))) = 3`,
    sql: `
      -- Bentuk 893f8cbf (PK alias_norm, tanpa kolom id; hanya pernah ada di DB evaluasi) tidak bisa diubah secara aditif:
      -- berhenti jelas alih-alih diam-diam mempertahankan PK global. docs/handover/DDL_S7_0.sql mengubahnya (tabel kosong).
      DO $guard$
      BEGIN
          IF to_regclass('principal_alias') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = current_schema() AND table_name = 'principal_alias' AND column_name = 'id') THEN
              RAISE EXCEPTION 'S7-0: principal_alias berbentuk lama 893f8cbf (PK alias_norm) — jalankan docs/handover/DDL_S7_0.sql';
          END IF;
      END $guard$;
      CREATE TABLE IF NOT EXISTS principal (
          id         text PRIMARY KEY DEFAULT gen_random_uuid()::text,
          code       text NOT NULL,
          name       text NOT NULL,
          is_active  boolean NOT NULL DEFAULT true,
          created_by text,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_by text,
          updated_at timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT principal_code_format CHECK (code ~ '^[A-Z0-9_-]{1,20}$'),
          CONSTRAINT principal_name_isi CHECK (btrim(name) <> '')
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_principal_code ON principal (code);
      CREATE TABLE IF NOT EXISTS principal_variant (
          principal_id text NOT NULL,
          variant_key  text NOT NULL DEFAULT '',
          created_by   text,
          created_at   timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT principal_variant_pkey PRIMARY KEY (principal_id, variant_key),
          CONSTRAINT principal_variant_principal_fk FOREIGN KEY (principal_id) REFERENCES principal (id) ON DELETE RESTRICT,
          CONSTRAINT principal_variant_key_format CHECK (variant_key ~ '^[A-Z0-9_-]{0,20}$')
      );
      -- B-SEDANG-2: nama tampilan varian (opsional, mis. "KINO NON FOOD") + aktif. ALTER (bukan kolom CREATE TABLE) agar DB
      -- yang sudah punya tabel varian bentuk 893f8cbf ikut lengkap dan urutan kolom sama di semua jalur.
      ALTER TABLE principal_variant ADD COLUMN IF NOT EXISTS name text;
      ALTER TABLE principal_variant ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
      -- Aturan kanonik varian (B-RENDAH; lintas baris -> tidak bisa CHECK, DITEGAKKAN S7-2 saat benih/tulis): alias untuk principal
      -- UTUH = variant_key NULL (bukan ''); varian '' hanya "varian dasar" pada principal yang JUGA punya varian lain (KINO '' vs
      -- NON_FOOD); principal tanpa varian lain tidak punya baris varian ''. no_claim_template.variant_key '' = principal utuh.
      -- alias_norm = bentuk normal normalizer S7-2 (CHECK): HURUF BESAR, tanpa spasi tepi, spasi tunggal (tanda baca bebas).
      CREATE TABLE IF NOT EXISTS principal_alias (
          id           text NOT NULL DEFAULT gen_random_uuid()::text,
          alias_norm   text NOT NULL,
          principal_id text NOT NULL,
          variant_key  text,
          alias_asli   text NOT NULL,
          jenis        text NOT NULL,
          sumber       text NOT NULL,
          created_by   text,
          created_at   timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT principal_alias_pkey PRIMARY KEY (id),
          CONSTRAINT principal_alias_principal_fk FOREIGN KEY (principal_id) REFERENCES principal (id) ON DELETE RESTRICT,
          CONSTRAINT principal_alias_variant_fk FOREIGN KEY (principal_id, variant_key)
              REFERENCES principal_variant (principal_id, variant_key) ON DELETE RESTRICT,
          CONSTRAINT principal_alias_norm_bentuk CHECK (alias_norm = upper(alias_norm) AND alias_norm ~ '^[^[:space:]]+( [^[:space:]]+)*$'),
          CONSTRAINT principal_alias_asli_isi CHECK (btrim(alias_asli) <> ''),
          CONSTRAINT principal_alias_sumber_isi CHECK (btrim(sumber) <> ''),
          CONSTRAINT principal_alias_jenis CHECK (jenis IN
              ('nama', 'kode_master_barang', 'label_mapping', 'nama_bank', 'nama_summary', 'nama_surat'))
      );
      -- Unik per kelompok (B-SEDANG-1): kode Master Barang 2 karakter terpisah dari nama/label/kode OPC. Tabrakan nama yang
      -- sah tetap DITOLAK (masuk laporan ambiguous S7-2) — JANGAN PERNAH ON CONFLICT DO UPDATE (alias diam-diam pindah principal).
      CREATE UNIQUE INDEX IF NOT EXISTS uq_principal_alias_kode_mb ON principal_alias (alias_norm) WHERE jenis = 'kode_master_barang';
      CREATE UNIQUE INDEX IF NOT EXISTS uq_principal_alias_nama ON principal_alias (alias_norm) WHERE jenis <> 'kode_master_barang';
      CREATE INDEX IF NOT EXISTS idx_principal_alias_principal ON principal_alias (principal_id, variant_key);
    `,
  },
  {
    // 2026-10-11 (S7-0 BL-63, owner 11 Okt: BINTANG grup utama, opsional; DRAFT — zona skema, butuh review manusia).
    // ADD COLUMN dengan DEFAULT: baris lama false seketika (tanpa rewrite). Satu bintang per user = indeks unik parsial.
    // TANPA backfill di sini: "user tepat 1 grup -> berbintang" = bagian BACKFILL docs/handover/DDL_S7_0.sql (manual).
    // Lihat db/migrations/0028_user_group_primary.sql. Indeks tersirat kolom ada -> sudahAda cukup memeriksa indeks.
    nama: "user_group.is_primary",
    sudahAda: `SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'uq_user_group_primary'`,
    sql: `
      ALTER TABLE user_group ADD COLUMN IF NOT EXISTS is_primary boolean NOT NULL DEFAULT false;
      CREATE UNIQUE INDEX IF NOT EXISTS uq_user_group_primary ON user_group (user_id) WHERE is_primary;
    `,
  },
  {
    // 2026-10-11 (K1a BL-59 Kasir ↔ Incaso, owner 11 Okt: per ORANG per hari, Tunai+Transfer+Giro lawan chequeAmount, kunci 20.00
    // WITA; DRAFT — zona uang + skema, butuh review manusia). Tabel baru saja (tanpa data). Lihat db/migrations/0029_kasir.sql.
    // Trigger append-only + REVOKE/GRANT (setoran, catatan, event) TIDAK di sini (pola repo) — docs/handover/DDL_K1A.sql WAJIB
    // dijalankan (juga bila DATABASE_MIGRATION_URL terpasang). sudahAda = SEMUA 11 indeks (PK + unik revisi + indeks baca) ada.
    // T2 (owner 11 Okt): uang tak teralokasi wajib dijelaskan sebelum Tutup -> kasir_tak_teralokasi_catatan + CHECK tutup_tuntas.
    nama: "kasir (setoran, catatan, hari, cache pelunasan)",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_indexes WHERE schemaname = current_schema() AND indexname IN
                   ('kasir_setoran_pkey', 'uq_kasir_setoran_revisi', 'kasir_selisih_catatan_pkey', 'idx_kasir_selisih_catatan_hari',
                    'kasir_hari_event_pkey', 'idx_kasir_hari_event_tanggal', 'kasir_pelunasan_pkey', 'idx_kasir_pelunasan_tanggal',
                    'kasir_pelunasan_faktur_pkey', 'kasir_tak_teralokasi_catatan_pkey', 'idx_kasir_tak_teralokasi_catatan_hari')) = 11`,
    sql: `
      CREATE TABLE IF NOT EXISTS kasir_setoran (
          id                bigserial PRIMARY KEY,
          tanggal           date NOT NULL,
          salesman_kode     text NOT NULL,
          revisi            integer NOT NULL,
          revisi_sebelumnya integer,
          tunai             numeric(18,2) NOT NULL,
          transfer          numeric(18,2) NOT NULL,
          giro              numeric(18,2) NOT NULL,
          no_form_kasir     text,
          bukti_transfer    text,
          catatan           text,
          dicatat_oleh      text NOT NULL,
          dicatat_pada      timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT uq_kasir_setoran_revisi UNIQUE (tanggal, salesman_kode, revisi),
          CONSTRAINT kasir_setoran_revisi_sebelumnya_fk FOREIGN KEY (tanggal, salesman_kode, revisi_sebelumnya)
              REFERENCES kasir_setoran (tanggal, salesman_kode, revisi),
          CONSTRAINT kasir_setoran_rantai CHECK (revisi >= 1 AND revisi_sebelumnya IS NOT DISTINCT FROM nullif(revisi - 1, 0)),
          CONSTRAINT kasir_setoran_nominal CHECK (tunai >= 0 AND transfer >= 0 AND giro >= 0),
          CONSTRAINT kasir_setoran_kode CHECK (salesman_kode <> '' AND salesman_kode = btrim(salesman_kode)),
          CONSTRAINT kasir_setoran_teks CHECK (btrim(coalesce(no_form_kasir, '-')) <> '' AND btrim(coalesce(bukti_transfer, '-')) <> ''
              AND btrim(coalesce(catatan, '-')) <> ''),
          CONSTRAINT kasir_setoran_oleh CHECK (btrim(dicatat_oleh) <> '')
      );
      CREATE TABLE IF NOT EXISTS kasir_selisih_catatan (
          id            bigserial PRIMARY KEY,
          tanggal       date NOT NULL,
          salesman_kode text NOT NULL,
          pelunasan     numeric(18,2) NOT NULL,
          setoran       numeric(18,2) NOT NULL,
          penjelasan    text NOT NULL,
          tindak_lanjut text NOT NULL,
          dicatat_oleh  text NOT NULL,
          dicatat_pada  timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT kasir_selisih_catatan_kode CHECK (salesman_kode = btrim(salesman_kode)),
          CONSTRAINT kasir_selisih_catatan_setoran CHECK (setoran >= 0),
          CONSTRAINT kasir_selisih_catatan_penjelasan CHECK (char_length(btrim(penjelasan)) >= 15),
          CONSTRAINT kasir_selisih_catatan_tindak_lanjut CHECK (tindak_lanjut IN ('setor_susulan', 'koreksi_incaso', 'lapor_om')),
          CONSTRAINT kasir_selisih_catatan_oleh CHECK (btrim(dicatat_oleh) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_kasir_selisih_catatan_hari ON kasir_selisih_catatan (tanggal, salesman_kode);
      CREATE TABLE IF NOT EXISTS kasir_hari_event (
          id       bigserial PRIMARY KEY,
          tanggal  date NOT NULL,
          jenis    text NOT NULL,
          alasan   text,
          snapshot jsonb,
          oleh     text NOT NULL,
          pada     timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT kasir_hari_event_jenis CHECK (jenis IN ('tutup', 'kunci', 'buka')),
          CONSTRAINT kasir_hari_event_alasan_buka CHECK (jenis <> 'buka' OR char_length(btrim(coalesce(alasan, ''))) >= 15),
          CONSTRAINT kasir_hari_event_snapshot CHECK ((jenis = 'buka') = (snapshot IS NULL)
              AND (snapshot IS NULL OR jsonb_typeof(snapshot) = 'object')),
          CONSTRAINT kasir_hari_event_tutup_tuntas CHECK (jenis <> 'tutup' OR coalesce(snapshot -> 'terhalang', 'null'::jsonb) = '[]'::jsonb),
          CONSTRAINT kasir_hari_event_oleh CHECK (btrim(oleh) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_kasir_hari_event_tanggal ON kasir_hari_event (tanggal, id);
      CREATE TABLE IF NOT EXISTS kasir_tak_teralokasi_catatan (
          id           bigserial PRIMARY KEY,
          tanggal      date NOT NULL,
          database_id  text NOT NULL,
          pelunasan_id bigint NOT NULL,
          sisa         numeric(18,2) NOT NULL,
          penjelasan   text NOT NULL,
          dicatat_oleh text NOT NULL,
          dicatat_pada timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT kasir_tak_teralokasi_catatan_database CHECK (btrim(database_id) <> ''),
          CONSTRAINT kasir_tak_teralokasi_catatan_sisa CHECK (sisa <> 0),
          CONSTRAINT kasir_tak_teralokasi_catatan_penjelasan CHECK (char_length(btrim(penjelasan)) >= 15),
          CONSTRAINT kasir_tak_teralokasi_catatan_oleh CHECK (btrim(dicatat_oleh) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_kasir_tak_teralokasi_catatan_hari ON kasir_tak_teralokasi_catatan (database_id, tanggal);
      CREATE TABLE IF NOT EXISTS kasir_pelunasan (
          database_id   text NOT NULL,
          pelunasan_id  bigint NOT NULL,
          nomor         text NOT NULL,
          tanggal       date NOT NULL,
          metode        text NOT NULL,
          cheque_amount numeric(18,2) NOT NULL,
          last_update   text,
          dibaca_pada   timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT kasir_pelunasan_pkey PRIMARY KEY (database_id, pelunasan_id),
          CONSTRAINT kasir_pelunasan_isi CHECK (btrim(database_id) <> '' AND btrim(nomor) <> '' AND btrim(metode) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_kasir_pelunasan_tanggal ON kasir_pelunasan (database_id, tanggal);
      CREATE TABLE IF NOT EXISTS kasir_pelunasan_faktur (
          database_id        text NOT NULL,
          pelunasan_id       bigint NOT NULL,
          faktur_id          bigint NOT NULL,
          nomor_faktur       text,
          master_salesman_id bigint,
          invoice_payment    numeric(18,2) NOT NULL,
          CONSTRAINT kasir_pelunasan_faktur_pkey PRIMARY KEY (database_id, pelunasan_id, faktur_id),
          CONSTRAINT kasir_pelunasan_faktur_pelunasan_fk FOREIGN KEY (database_id, pelunasan_id)
              REFERENCES kasir_pelunasan (database_id, pelunasan_id) ON DELETE CASCADE
      );
    `,
  },
  {
    // 2026-10-11 (S7-2 BL-64; DRAFT — zona skema, butuh review manusia). Riwayat principal/varian/alias APPEND-ONLY, ditulis
    // dalam transaksi yang sama dengan perubahannya. EXPAND saja: tabel baru tanpa pembaca lama. Trigger tolak UPDATE/DELETE/
    // TRUNCATE + REVOKE + USAGE sequence = docs/handover/DDL_S7_2.sql (IT Support saat deploy), BUKAN di sini — jalur tulis
    // /api/principals menolak 503 bila trigger itu belum ada. sudahAda lewat pg_indexes (tidak bergantung hak, RENDAH S7-0).
    // Lihat db/migrations/0030_principal_log.sql.
    nama: "principal_log",
    sudahAda: `SELECT 1 FROM pg_indexes WHERE schemaname = current_schema()
               AND indexname IN ('principal_log_pkey', 'idx_principal_log_principal') HAVING count(*) = 2`,
    sql: `
      CREATE TABLE IF NOT EXISTS principal_log (
          id           bigserial PRIMARY KEY,
          entitas      text NOT NULL,
          kunci        text NOT NULL,
          principal_id text NOT NULL,
          aksi         text NOT NULL,
          before       jsonb,
          after        jsonb,
          aktor        text NOT NULL,
          waktu        timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT principal_log_entitas CHECK (entitas IN ('principal', 'varian', 'alias')),
          CONSTRAINT principal_log_aksi CHECK (aksi IN ('buat', 'aktif', 'nonaktif', 'hapus')),
          CONSTRAINT principal_log_aktor_isi CHECK (btrim(aktor) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_principal_log_principal ON principal_log (principal_id, id);
    `,
  },
  {
    // 2026-10-12 (K1b BL-59 pembaca pelunasan Accurate Kasir; DRAFT — zona uang + skema, butuh review manusia). Tabel baru saja
    // (tanpa data, tanpa trigger: cache). Hak accapi_app (SELECT/INSERT/UPDATE) = docs/handover/DDL_K1B.sql. Lihat
    // db/migrations/0031_kasir_baca.sql; SESUDAH entri principal_log (0030, S7-2 #160). ADD COLUMN = EXPAND KOLOM saja; CHECK sebab tabel versi
    // awal TIDAK diperluas (versi awal hanya di DB uji: DROP TABLE kasir_pelunasan_baca lalu jalankan ulang — tabel status, bukan data uang).
    nama: "kasir_pelunasan_baca (status baca K1b)",
    // sudahAda lewat katalog (pg_indexes + pg_attribute), BUKAN information_schema: tanpa hak tabel information_schema kosong ->
    // ALTER 42501 -> crash loop (tinjauan B putaran 2, pola S7-0).
    sudahAda: `SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'kasir_pelunasan_baca_pkey'
               AND (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('kasir_pelunasan_baca') AND NOT attisdropped
                    AND attname IN ('akun_sinkron', 'penuh_tertunda_pada')) = 2`,
    sql: `
      CREATE TABLE IF NOT EXISTS kasir_pelunasan_baca (
          database_id   text NOT NULL,
          tanggal       date NOT NULL,
          status        text NOT NULL,
          sebab         text,
          pesan         text,
          jumlah_daftar integer,
          sisa_detail   integer,
          ditolak       jsonb NOT NULL DEFAULT '[]'::jsonb,
          token         text,
          mulai_pada    timestamptz NOT NULL DEFAULT now(),
          selesai_pada  timestamptz,
          lengkap_pada  timestamptz,
          pemicu        text NOT NULL,
          akun_sinkron  text,
          penuh_tertunda_pada timestamptz,
          CONSTRAINT kasir_pelunasan_baca_pkey PRIMARY KEY (database_id, tanggal),
          CONSTRAINT kasir_pelunasan_baca_status CHECK (status IN ('berjalan', 'lengkap', 'sebagian', 'gagal')),
          CONSTRAINT kasir_pelunasan_baca_sebab CHECK (sebab IS NULL OR sebab IN ('sesi_sinkron', 'hak_akses', 'batas_laju', 'accurate_5xx',
              'jaringan', 'tidak_pasti', 'ditolak', 'bentuk', 'nominal', 'terpotong', 'hapus_massal')),
          CONSTRAINT kasir_pelunasan_baca_isi CHECK (btrim(database_id) <> '' AND btrim(pemicu) <> '' AND jsonb_typeof(ditolak) = 'array'
              AND jumlah_daftar >= 0 AND sisa_detail >= 0 AND sisa_detail <= jumlah_daftar),
          CONSTRAINT kasir_pelunasan_baca_konsisten CHECK ((status = 'gagal') = (sebab IS NOT NULL)
              AND (status = 'berjalan') = (token IS NOT NULL) AND (status = 'berjalan') = (selesai_pada IS NULL)
              AND (status <> 'lengkap' OR (coalesce(sisa_detail, -1) = 0 AND jumlah_daftar IS NOT NULL
                  AND ditolak = '[]'::jsonb AND lengkap_pada IS NOT NULL)))
      );
      ALTER TABLE kasir_pelunasan_baca ADD COLUMN IF NOT EXISTS akun_sinkron text;
      ALTER TABLE kasir_pelunasan_baca ADD COLUMN IF NOT EXISTS penuh_tertunda_pada timestamptz;
    `,
  },
  {
    // 2026-10-12 (K2a, BL-59; owner 12 Okt: setoran Giro WAJIB nomor BG + tanggal jatuh tempo). Dua kolom nullable di kasir_setoran +
    // CHECK aturan owner JUGA di DB (keputusan orkestrator sesudah tinjauan B: tabel belum ada di produksi -> murah): Giro > 0 -> nomor BG +
    // jatuh tempo; Transfer > 0 -> bukti_transfer; nominal > 0 -> no_form_kasir. Tabel kasir_setoran KOSONG sampai K2a (tak ada route tulis
    // sebelumnya) -> ADD CONSTRAINT aman. SESUDAH entri kasir K1a. Lihat db/migrations/0032_kasir_setoran_giro.sql + docs/handover/DDL_K2A.sql
    // (pemilik, SEBELUM image: accapi_app bukan pemilik). sudahAda lewat katalog pg_attribute/pg_constraint (tanpa hak tabel
    // information_schema kosong -> ALTER 42501 -> crash loop).
    nama: "kasir_setoran giro (K2a)",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('kasir_setoran') AND NOT attisdropped
                 AND attname IN ('giro_nomor', 'giro_jatuh_tempo')) = 2
               AND (SELECT count(*) FROM pg_constraint WHERE conrelid = to_regclass('kasir_setoran') AND conname IN ('kasir_setoran_giro_nomor',
                 'kasir_setoran_giro_wajib', 'kasir_setoran_bukti_wajib', 'kasir_setoran_form_wajib')) = 4`,
    sql: `
      ALTER TABLE kasir_setoran ADD COLUMN IF NOT EXISTS giro_nomor text;
      ALTER TABLE kasir_setoran ADD COLUMN IF NOT EXISTS giro_jatuh_tempo date;
      DO $k2a$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'kasir_setoran'::regclass AND conname = 'kasir_setoran_giro_nomor') THEN
          ALTER TABLE kasir_setoran ADD CONSTRAINT kasir_setoran_giro_nomor CHECK (btrim(giro_nomor) <> '');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'kasir_setoran'::regclass AND conname = 'kasir_setoran_giro_wajib') THEN
          ALTER TABLE kasir_setoran ADD CONSTRAINT kasir_setoran_giro_wajib CHECK (giro = 0 OR (giro_nomor IS NOT NULL AND giro_jatuh_tempo IS NOT NULL));
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'kasir_setoran'::regclass AND conname = 'kasir_setoran_bukti_wajib') THEN
          ALTER TABLE kasir_setoran ADD CONSTRAINT kasir_setoran_bukti_wajib CHECK (transfer = 0 OR bukti_transfer IS NOT NULL);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'kasir_setoran'::regclass AND conname = 'kasir_setoran_form_wajib') THEN
          ALTER TABLE kasir_setoran ADD CONSTRAINT kasir_setoran_form_wajib CHECK ((tunai + transfer + giro) = 0 OR no_form_kasir IS NOT NULL);
        END IF;
      END $k2a$;
    `,
  },
  {
    // 2026-10-12 (O1 order per cabang Accurate; DRAFT — zona skema + jalur order, butuh review manusia). EXPAND KOLOM saja pada tabel
    // lama (item, customer, sales_profile) — ALTER butuh role PEMILIK: tanpa DATABASE_MIGRATION_URL jalankan docs/handover/DDL_O1.sql
    // SEBELUM image (sesudahnya entri ini SKIP). sudahAda lewat pg_attribute (tanpa hak tabel information_schema kosong -> ALTER 42501 ->
    // crash loop). Putaran 1: + sales_profile.accurate_linked (tautan salesman dilepas tanpa menghapus profil Form Kontrol).
    // Lihat db/migrations/0033_order_cabang.sql.
    nama: "order cabang (item/customer/sales_profile O1)",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('item') AND NOT attisdropped
                   AND attname IN ('branch_id', 'suspended', 'char_field2')) = 3
               AND (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('customer') AND NOT attisdropped
                   AND attname = 'suspended') = 1
               AND (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('sales_profile') AND NOT attisdropped
                   AND attname = 'accurate_linked') = 1`,
    sql: `
      ALTER TABLE item ADD COLUMN IF NOT EXISTS branch_id bigint;
      ALTER TABLE item ADD COLUMN IF NOT EXISTS suspended boolean NOT NULL DEFAULT false;
      ALTER TABLE item ADD COLUMN IF NOT EXISTS char_field2 text;
      ALTER TABLE customer ADD COLUMN IF NOT EXISTS suspended boolean NOT NULL DEFAULT false;
      ALTER TABLE sales_profile ADD COLUMN IF NOT EXISTS accurate_linked boolean NOT NULL DEFAULT false;
    `,
  },
  {
    // 2026-10-12 (FK-MSM2 kunjungan luar rute + konfirmasi masuk JKS; DRAFT — zona skema, butuh review manusia). Tabel BARU saja (EXPAND,
    // tanpa data/trigger/pembaca lama). CREATE butuh hak CREATE di skema: tanpa DATABASE_MIGRATION_URL jalankan docs/handover/DDL_FK_MSM2.sql
    // SEBELUM image (sesudahnya entri ini SKIP). Hak accapi_app (SELECT/INSERT/UPDATE, tanpa DELETE) HANYA di DDL itu. sudahAda lewat
    // katalog (pg_indexes + pg_attribute), bukan information_schema (tanpa hak tabel kosong -> CREATE 42501 -> crash loop).
    // Lihat db/migrations/0034_kunjungan_luar_rute.sql. 13 Okt: + batal lunak (dibatalkan_pada/oleh, UNIQUE parsial belum batal) — draf 12 Okt
    // tidak pernah dijalankan di produksi, jadi bentuk tabel diganti langsung (bukan migrasi baru).
    nama: "kunjungan_luar_rute (FK-MSM2)",
    sudahAda: `SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'idx_klr_unik'
               AND (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('kunjungan_luar_rute') AND NOT attisdropped
                    AND attname IN ('konfirmasi', 'jks_id', 'dikonfirmasi_pada', 'dibatalkan_pada')) = 4`,
    sql: `
      CREATE TABLE IF NOT EXISTS kunjungan_luar_rute (
          id                     text PRIMARY KEY,
          sales_code             text NOT NULL,
          principle              text NOT NULL,
          tanggal                text NOT NULL,
          cust_code              text NOT NULL,
          cust_name              text NOT NULL,
          alamat                 text,
          customer_id            bigint,
          dibuat_oleh            text NOT NULL,
          dibuat_oleh_nama       text,
          dibuat_pada            timestamptz NOT NULL DEFAULT now(),
          konfirmasi             text NOT NULL DEFAULT 'menunggu',
          hari                   text,
          minggu_pattern         text,
          jks_id                 text,
          dikonfirmasi_oleh      text,
          dikonfirmasi_oleh_nama text,
          dikonfirmasi_pada      timestamptz,
          dibatalkan_pada        timestamptz,
          dibatalkan_oleh        text,
          CONSTRAINT kunjungan_luar_rute_konfirmasi CHECK (konfirmasi IN ('menunggu', 'jks', 'tidak', 'sudah_jks')),
          CONSTRAINT kunjungan_luar_rute_isi CHECK (btrim(sales_code) <> '' AND btrim(principle) <> '' AND btrim(cust_code) <> ''
              AND tanggal ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
          CONSTRAINT kunjungan_luar_rute_jadwal CHECK ((hari IS NULL OR hari IN ('Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'))
              AND (minggu_pattern IS NULL OR minggu_pattern IN ('ganjil', 'genap', 'all'))),
          CONSTRAINT kunjungan_luar_rute_jks CHECK (konfirmasi <> 'jks' OR (jks_id IS NOT NULL AND hari IS NOT NULL
              AND minggu_pattern IS NOT NULL AND dikonfirmasi_pada IS NOT NULL)),
          CONSTRAINT kunjungan_luar_rute_batal CHECK ((dibatalkan_pada IS NULL) = (dibatalkan_oleh IS NULL)
              AND (dibatalkan_pada IS NULL OR konfirmasi <> 'jks'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_klr_unik ON kunjungan_luar_rute (sales_code, cust_code, principle, tanggal) WHERE dibatalkan_pada IS NULL;
      CREATE INDEX IF NOT EXISTS idx_klr_jks ON kunjungan_luar_rute (jks_id);
    `,
  },
  {
    // 2026-10-13 (NOO toko baru dari kunjungan salesman; zona §3 skema + DATA PRIBADI — butuh review manusia). Tabel BARU saja (EXPAND).
    // CREATE butuh hak CREATE di skema: tanpa DATABASE_MIGRATION_URL jalankan docs/handover/DDL_NOO.sql SEBELUM image (sesudahnya entri ini
    // SKIP). Hak accapi_app (SELECT/INSERT/UPDATE, tanpa DELETE) HANYA di DDL itu. sudahAda lewat katalog (pg_indexes + pg_attribute).
    // SQL = db/migrations/0035_noo_toko.sql (uji lib/form-kontrol/noo-pg.test.ts membandingkan katalognya).
    nama: "noo_toko (NOO)",
    sudahAda: `SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'idx_noo_customer'
               AND (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('noo_toko') AND NOT attisdropped
                    AND attname IN ('nik', 'foto_ktp', 'duplikat_dikonfirmasi', 'ditautkan_pada')) = 4`,
    sql: `
      CREATE TABLE IF NOT EXISTS noo_toko (
          id                    text PRIMARY KEY,
          kode                  text NOT NULL,
          sales_code            text NOT NULL,
          principle             text NOT NULL,
          branch_id             bigint NOT NULL,
          branch_name           text,
          tanggal               text NOT NULL,
          nama_toko             text NOT NULL,
          nama_pemilik          text NOT NULL,
          alamat                text NOT NULL,
          no_hp                 text NOT NULL,
          nik                   text NOT NULL,
          nama_ktp              text NOT NULL,
          foto_ktp              text NOT NULL,
          foto_toko             text NOT NULL,
          lat                   double precision NOT NULL,
          lng                   double precision NOT NULL,
          akurasi               double precision NOT NULL,
          gps_flag              text,
          status                text NOT NULL DEFAULT 'menunggu_spv',
          duplikat_dengan       text,
          alasan_duplikat       text,
          duplikat_dikonfirmasi boolean NOT NULL DEFAULT false,
          dibuat_oleh           text NOT NULL,
          dibuat_oleh_nama      text,
          dibuat_pada           timestamptz NOT NULL DEFAULT now(),
          diputuskan_oleh       text,
          diputuskan_oleh_nama  text,
          diputuskan_pada       timestamptz,
          alasan_tolak          text,
          customer_id           bigint,
          customer_no           text,
          ditautkan_oleh        text,
          ditautkan_oleh_nama   text,
          ditautkan_pada        timestamptz,
          CONSTRAINT noo_toko_status CHECK (status IN ('menunggu_spv', 'disetujui', 'ditolak', 'terdaftar')),
          CONSTRAINT noo_toko_isi CHECK (kode ~ '^NOO-[0-9A-Z]{8}$' AND btrim(sales_code) <> '' AND btrim(principle) <> ''
              AND tanggal ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND btrim(nama_toko) <> '' AND btrim(nama_pemilik) <> '' AND btrim(alamat) <> ''
              AND btrim(nama_ktp) <> ''),
          CONSTRAINT noo_toko_pribadi CHECK (nik ~ '^[0-9]{16}$' AND no_hp ~ '^08[1-9][0-9]{7,10}$'
              AND foto_ktp ~ '^[0-9a-f-]{36}[.]jpg$' AND foto_toko ~ '^[0-9a-f-]{36}[.]jpg$' AND foto_ktp <> foto_toko),
          CONSTRAINT noo_toko_gps CHECK (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180 AND akurasi >= 0),
          CONSTRAINT noo_toko_duplikat CHECK ((duplikat_dengan IS NULL) = (alasan_duplikat IS NULL)
              AND (alasan_duplikat IS NULL OR btrim(alasan_duplikat) <> '')
              AND (NOT duplikat_dikonfirmasi OR duplikat_dengan IS NOT NULL)
              AND (duplikat_dengan IS NULL OR status IN ('menunggu_spv', 'ditolak') OR duplikat_dikonfirmasi)),
          CONSTRAINT noo_toko_keputusan CHECK ((status = 'menunggu_spv') = (diputuskan_pada IS NULL)
              AND (diputuskan_pada IS NULL) = (diputuskan_oleh IS NULL)
              AND (status = 'ditolak') = (alasan_tolak IS NOT NULL)
              AND (alasan_tolak IS NULL OR btrim(alasan_tolak) <> '')),
          CONSTRAINT noo_toko_tautan CHECK ((status = 'terdaftar') = (customer_id IS NOT NULL)
              AND (customer_id IS NULL) = (customer_no IS NULL)
              AND (customer_id IS NULL) = (ditautkan_pada IS NULL)
              AND (ditautkan_pada IS NULL) = (ditautkan_oleh IS NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_noo_kode ON noo_toko (kode);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_noo_customer ON noo_toko (customer_id) WHERE customer_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_noo_sales ON noo_toko (sales_code, status);
      CREATE INDEX IF NOT EXISTS idx_noo_antrean ON noo_toko (status, branch_id);
      CREATE INDEX IF NOT EXISTS idx_noo_nik ON noo_toko (nik) WHERE status <> 'ditolak';
      CREATE INDEX IF NOT EXISTS idx_noo_hp ON noo_toko (no_hp) WHERE status <> 'ditolak';
    `,
  },
  {
    // 2026-10-16 (Supervisor Review SR-1; zona §3 skema + jalur sinkron — butuh review manusia). EXPAND saja: 4 kolom ringkas nullable TANPA
    // default di sales_invoice (hanya katalog), sales_profile.no_hp + CHECK, tabel baru toko_koordinat. ALTER/CREATE butuh role PEMILIK:
    // tanpa DATABASE_MIGRATION_URL jalankan docs/handover/DDL_SUPERVISOR_REVIEW.sql SEBELUM image (sesudahnya entri ini SKIP); hak accapi_app
    // (toko_koordinat SELECT/INSERT/UPDATE) HANYA di DDL itu. sudahAda lewat katalog (pg_attribute + pg_constraint), bukan information_schema
    // (tanpa hak tabel kosong -> ALTER 42501 -> crash loop). SQL = db/migrations/0036_supervisor_review.sql + (tinjauan A #191) lock_timeout
    // 5 dtk (ALTER sales_invoice ±2,3 GB tidak menunggu kunci kueri/webhook tanpa batas; tertahan = container gagal start, jalankan DDL dulu)
    // + hak toko_koordinat setara DDL bila role aplikasi ada. Produksi PUNYA DATABASE_MIGRATION_URL: tanpa DDL entri ini yang menerapkan.
    // SET/RESET (bukan SET LOCAL): satu koneksi dipakai semua entri; RESET mengembalikan bawaan untuk entri sesudahnya.
    nama: "supervisor review (SR-1)",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('sales_invoice') AND NOT attisdropped
                 AND attname IN ('salesman_id', 'qty_total', 'jumlah_item', 'dpp')) = 4
               AND (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('sales_profile') AND NOT attisdropped AND attname = 'no_hp') = 1
               AND (SELECT count(*) FROM pg_constraint WHERE (conrelid = to_regclass('sales_profile') AND conname = 'sales_profile_no_hp')
                 OR (conrelid = to_regclass('toko_koordinat') AND conname = 'toko_koordinat_wilayah')) = 2`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE IF EXISTS sales_invoice ADD COLUMN IF NOT EXISTS salesman_id bigint, ADD COLUMN IF NOT EXISTS qty_total numeric,
          ADD COLUMN IF NOT EXISTS jumlah_item integer, ADD COLUMN IF NOT EXISTS dpp numeric(18,2);
      ALTER TABLE sales_profile ADD COLUMN IF NOT EXISTS no_hp text;
      DO $sr1$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'sales_profile'::regclass AND conname = 'sales_profile_no_hp') THEN
          ALTER TABLE sales_profile ADD CONSTRAINT sales_profile_no_hp CHECK (no_hp ~ '^08[1-9][0-9]{7,10}$');
        END IF;
      END $sr1$;
      CREATE TABLE IF NOT EXISTS toko_koordinat (
          cust_code       text PRIMARY KEY,
          lat             double precision NOT NULL,
          lng             double precision NOT NULL,
          diperbarui_pada timestamptz NOT NULL DEFAULT now(),
          diperbarui_oleh text NOT NULL,
          CONSTRAINT toko_koordinat_wilayah CHECK (lat BETWEEN -11 AND 6 AND lng BETWEEN 95 AND 141)
      );
      DO $sr1hak$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE DELETE, TRUNCATE ON toko_koordinat FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON toko_koordinat TO accapi_app;
        END IF;
      END $sr1hak$;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-10-27 (audit desain 001 No 6 dan 18; zona §3 skema + jejak keputusan, butuh review manusia). Tabel baru APPEND-ONLY saja
    // (tanpa pembaca lama, tanpa trigger): Cabut penjelasan Verifikasi balik dan Cabut konfirmasi order ganda menyalin baris yang dicabut
    // + alasan ke sini dalam transaksi yang sama dengan DELETE-nya. Hak accapi_app SELECT/INSERT saja bila role itu ada (pola SR-1).
    // sudahAda lewat pg_indexes (katalog, tanpa hak tabel). SQL = db/migrations/0038_pencabutan_log.sql (0037 dipakai cabang lain).
    nama: "pencabutan_log",
    sudahAda: `SELECT 1 FROM pg_indexes WHERE schemaname = current_schema()
               AND indexname IN ('pencabutan_log_pkey', 'idx_pencabutan_log_kunci') HAVING count(*) = 2`,
    sql: `
      CREATE TABLE IF NOT EXISTS pencabutan_log (
          id          bigserial PRIMARY KEY,
          jenis       text NOT NULL,
          kunci       text NOT NULL,
          baris_lama  jsonb NOT NULL,
          alasan      text NOT NULL,
          oleh        text NOT NULL,
          waktu       timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT pencabutan_log_jenis CHECK (jenis IN ('invoice_verify_note', 'order_dupe_ack')),
          CONSTRAINT pencabutan_log_alasan CHECK (btrim(alasan) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_pencabutan_log_kunci ON pencabutan_log (jenis, kunci, id);
      DO $pencabutan$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE UPDATE, DELETE, TRUNCATE ON pencabutan_log FROM accapi_app;
          GRANT SELECT, INSERT ON pencabutan_log TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE pencabutan_log_id_seq TO accapi_app;
        END IF;
      END $pencabutan$;
    `,
  },
  {
    // 2026-10-23 (pencatat perubahan rincian faktur; zona §3 skema + jalur sinkron — butuh review manusia). Tabel BARU saja (EXPAND,
    // tanpa pembaca lama). SQL = db/migrations/0037_sales_invoice_line_change.sql (lib/sales-invoice-change-pg.test.ts membandingkan
    // katalog entri ini dengan berkas itu dan Drizzle). sudahAda lewat katalog (pg_indexes), bukan information_schema. Hak accapi_app
    // (SELECT/INSERT + sequence) ikut di sini bila role ada. Produksi PUNYA DATABASE_MIGRATION_URL: entri ini yang menerapkan.
    nama: "sales_invoice_line_change",
    sudahAda: `SELECT 1 FROM pg_indexes WHERE schemaname = current_schema()
               AND indexname IN ('idx_silc_item_no', 'idx_silc_invoice_id') HAVING count(*) = 2`,
    sql: `
      CREATE TABLE IF NOT EXISTS sales_invoice_line_change (
          id              bigserial     PRIMARY KEY,
          invoice_id      bigint        NOT NULL,
          invoice_number  text          NOT NULL,
          trans_date      text          NOT NULL,
          customer_no     text          NOT NULL DEFAULT '',
          kind            text          NOT NULL,
          line_id         bigint,
          item_no         text          NOT NULL,
          item_name       text          NOT NULL DEFAULT '',
          old_line        jsonb,
          new_line        jsonb,
          base_qty_delta  numeric,
          total_before    numeric(18,2),
          total_after     numeric(18,2),
          app_key         text,
          source          text          NOT NULL,
          saved_at        timestamptz,
          printed_at      timestamptz,
          printed_by      text          NOT NULL DEFAULT '',
          after_print     boolean       NOT NULL,
          detected_at     timestamptz   NOT NULL DEFAULT now(),
          CONSTRAINT sales_invoice_line_change_kind CHECK (kind IN ('removed', 'added', 'changed', 'invoice_deleted')),
          CONSTRAINT sales_invoice_line_change_source CHECK (source IN ('webhook', 'backfill', 'send'))
      );
      CREATE INDEX IF NOT EXISTS idx_silc_item_no ON sales_invoice_line_change (item_no, detected_at);
      CREATE INDEX IF NOT EXISTS idx_silc_invoice_id ON sales_invoice_line_change (invoice_id);
      DO $silc$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT ON sales_invoice_line_change TO accapi_app;
          GRANT USAGE ON SEQUENCE sales_invoice_line_change_id_seq TO accapi_app;
        END IF;
      END $silc$;
    `,
  },
  {
    // 2026-11-03. OFF Program Control: tipe "Lainnya" wajib alasan (type_note) dan beban per item (beban: CL ditagih ke
    // principal | DM beban distributor). Keduanya nullable: NULL = data lama (tanpa alasan, beban CL). SQL = db/migrations/0039.
    nama: "off_batch_item.type_note + beban",
    sudahAda: `SELECT 1 FROM information_schema.columns
               WHERE table_name = 'off_batch_item' AND column_name IN ('type_note', 'beban') HAVING count(*) = 2`,
    sql: `
      ALTER TABLE off_batch_item ADD COLUMN IF NOT EXISTS type_note TEXT;
      ALTER TABLE off_batch_item ADD COLUMN IF NOT EXISTS beban TEXT;
    `,
  },
  {
    // 2026-11-03. OFF Program Control: Potong Tagihan dicatat Incaso dengan nomor faktur (satu item boleh beberapa faktur),
    // plus indeks cari faktur per nomor. Aditif: tabel baru + 2 indeks, tanpa UPDATE data. SQL = db/migrations/0040.
    nama: "off_potong_tagihan + idx_sales_invoice_number",
    sudahAda: `SELECT 1 FROM pg_indexes WHERE indexname = 'idx_sales_invoice_number'
               AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'off_potong_tagihan')`,
    sql: `
      CREATE TABLE IF NOT EXISTS off_potong_tagihan (
          id            TEXT PRIMARY KEY,
          batch_id      TEXT NOT NULL REFERENCES off_batch(id),
          item_id       TEXT NOT NULL REFERENCES off_batch_item(id),
          payment_id    TEXT NOT NULL REFERENCES off_payment(id),
          invoice_id    BIGINT,
          invoice_no    TEXT NOT NULL,
          customer_no   TEXT,
          customer_name TEXT,
          amount        DOUBLE PRECISION NOT NULL,
          created_by    TEXT,
          created_at    TIMESTAMP NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_off_potong_tagihan_invoice ON off_potong_tagihan (invoice_no);
      CREATE INDEX IF NOT EXISTS idx_off_potong_tagihan_batch ON off_potong_tagihan (batch_id);
      CREATE INDEX IF NOT EXISTS idx_sales_invoice_number ON sales_invoice (number);
      DO $opt$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT ON off_potong_tagihan TO accapi_app;
        END IF;
      END $opt$;
    `,
  },
  {
    // 2026-11-13 (JKS Web-LL siklus 4 minggu + dua tipe sales + Item Super; zona §3 skema — butuh review manusia). EXPAND: 8 kolom nullable
    // jks_master, sales_profile.sumber_order (nilai awal principal SEKALI saat kolom dibuat), 2 tabel baru. SQL = db/migrations/0041.
    // Tanpa DATABASE_MIGRATION_URL jalankan docs/handover/DDL_JKS_ITEM_SUPER.sql SEBELUM image (sesudahnya entri ini SKIP).
    nama: "jks web-ll + item super",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('jks_master') AND NOT attisdropped
                 AND attname IN ('urutan', 'kategori', 'kelas_a', 'target_toko', 'omzet_rata', 'status_jks', 'sales_sebelum', 'lokasi_dari')) = 8
               AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('sales_profile') AND conname = 'sales_profile_sumber_order')
               AND (SELECT count(*) FROM pg_indexes WHERE schemaname = current_schema() AND indexname IN ('idx_item_super_unik', 'idx_tis_unik')) = 2`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE IF EXISTS jks_master ADD COLUMN IF NOT EXISTS urutan integer, ADD COLUMN IF NOT EXISTS kategori text, ADD COLUMN IF NOT EXISTS kelas_a boolean,
          ADD COLUMN IF NOT EXISTS target_toko numeric(18,2), ADD COLUMN IF NOT EXISTS omzet_rata numeric(18,2), ADD COLUMN IF NOT EXISTS status_jks text,
          ADD COLUMN IF NOT EXISTS sales_sebelum text, ADD COLUMN IF NOT EXISTS lokasi_dari text;
      DO $so$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'sales_profile'::regclass AND attname = 'sumber_order' AND NOT attisdropped) THEN
          ALTER TABLE sales_profile ADD COLUMN sumber_order text NOT NULL DEFAULT 'accapi';
          UPDATE sales_profile SET sumber_order = 'principal' WHERE upper(principle) ~ '(KINO|RECKITT|GODREJ|HEINZ|MOTASA|CUSSONS)';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'sales_profile'::regclass AND conname = 'sales_profile_sumber_order') THEN
          ALTER TABLE sales_profile ADD CONSTRAINT sales_profile_sumber_order CHECK (sumber_order IN ('accapi', 'principal'));
        END IF;
      END $so$;
      CREATE TABLE IF NOT EXISTS item_super (
          id            text PRIMARY KEY,
          principle     text NOT NULL,
          channel       text NOT NULL,
          sales_code    text NOT NULL DEFAULT '',
          kode_barang   text NOT NULL,
          kode_lain     text[] NOT NULL DEFAULT '{}'::text[],
          nama_barang   text NOT NULL,
          peringkat     integer NOT NULL,
          kontribusi    numeric(9,6),
          omzet_rata    numeric(18,2),
          jumlah_toko   integer,
          periode       text NOT NULL,
          diunggah_oleh text NOT NULL,
          diunggah_pada timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT item_super_channel CHECK (channel IN ('GT', 'MT', 'NKA'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_item_super_unik ON item_super (principle, channel, sales_code, kode_barang);
      CREATE TABLE IF NOT EXISTS tawaran_item_super (
          id              text PRIMARY KEY,
          sales_code      text NOT NULL,
          cust_code       text NOT NULL,
          principle       text NOT NULL,
          tanggal         text NOT NULL,
          kode_barang     text NOT NULL,
          nama_barang     text NOT NULL,
          ditawarkan      boolean NOT NULL,
          dipesan         boolean,
          alasan          text,
          catatan         text,
          dibuat_oleh     text NOT NULL,
          diperbarui_pada timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT tawaran_item_super_isi CHECK ((ditawarkan AND dipesan IS NOT NULL) OR (NOT ditawarkan AND dipesan IS NULL)),
          CONSTRAINT tawaran_item_super_alasan CHECK (dipesan IS TRUE OR alasan IS NOT NULL)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_tis_unik ON tawaran_item_super (sales_code, cust_code, principle, tanggal, kode_barang);
      CREATE INDEX IF NOT EXISTS idx_tis_sales_tanggal ON tawaran_item_super (sales_code, tanggal);
      DO $tis$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE UPDATE, TRUNCATE ON item_super FROM accapi_app;
          GRANT SELECT, INSERT, DELETE ON item_super TO accapi_app;
          REVOKE DELETE, TRUNCATE ON tawaran_item_super FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON tawaran_item_super TO accapi_app;
        END IF;
      END $tis$;
    `,
  },
  {
    // 2026-11-14 (GPS kunjungan; zona §3 skema — butuh review manusia). EXPAND: 3 kolom nullable ao_control_daily (titik check-out),
    // toko_koordinat.status (fix | validasi, default 'fix' = katalog saja) + CHECK, tabel baru pengajuan_lokasi (check-in/check-out di luar radius
    // = pengajuan ke IT). SQL = db/migrations/0042. Tanpa DATABASE_MIGRATION_URL jalankan docs/handover/DDL_GPS_KUNJUNGAN.sql SEBELUM image.
    nama: "gps kunjungan",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('ao_control_daily') AND NOT attisdropped
                 AND attname IN ('checkout_lat', 'checkout_lng', 'checkout_accuracy')) = 3
               AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('toko_koordinat') AND conname = 'toko_koordinat_status')
               AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'idx_pengajuan_lokasi_unik')`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE IF EXISTS ao_control_daily ADD COLUMN IF NOT EXISTS checkout_lat double precision,
          ADD COLUMN IF NOT EXISTS checkout_lng double precision, ADD COLUMN IF NOT EXISTS checkout_accuracy double precision;
      ALTER TABLE IF EXISTS toko_koordinat ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'fix';
      DO $tk$ BEGIN
        IF to_regclass('toko_koordinat') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint
            WHERE conrelid = to_regclass('toko_koordinat') AND conname = 'toko_koordinat_status') THEN
          ALTER TABLE toko_koordinat ADD CONSTRAINT toko_koordinat_status CHECK (status IN ('fix', 'validasi'));
        END IF;
      END $tk$;
      CREATE TABLE IF NOT EXISTS pengajuan_lokasi (
          id               text PRIMARY KEY,
          sales_code       text NOT NULL,
          cust_code        text NOT NULL,
          principle        text NOT NULL,
          tanggal          text NOT NULL,
          tahap            text NOT NULL,
          lat              double precision NOT NULL,
          lng              double precision NOT NULL,
          akurasi          double precision NOT NULL,
          titik_lat        double precision NOT NULL,
          titik_lng        double precision NOT NULL,
          status_titik     text NOT NULL,
          jarak_m          integer NOT NULL,
          radius_m         integer NOT NULL,
          alasan           text NOT NULL,
          status           text NOT NULL DEFAULT 'menunggu',
          diajukan_oleh    text,
          diajukan_pada    timestamptz NOT NULL DEFAULT now(),
          diputuskan_oleh  text,
          diputuskan_pada  timestamptz,
          catatan_putusan  text,
          titik_dipindah   boolean NOT NULL DEFAULT false,
          CONSTRAINT pengajuan_lokasi_tahap CHECK (tahap IN ('checkin', 'checkout')),
          CONSTRAINT pengajuan_lokasi_status CHECK (status IN ('menunggu', 'disetujui', 'ditolak')),
          CONSTRAINT pengajuan_lokasi_alasan CHECK (btrim(alasan) <> '')
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_pengajuan_lokasi_unik ON pengajuan_lokasi (sales_code, cust_code, principle, tanggal, tahap);
      CREATE INDEX IF NOT EXISTS idx_pengajuan_lokasi_status ON pengajuan_lokasi (status, diajukan_pada);
      DO $pl$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE DELETE, TRUNCATE ON pengajuan_lokasi FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON pengajuan_lokasi TO accapi_app;
        END IF;
      END $pl$;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-11-14 (order kunjungan, dua alur order salesman; zona §3 skema — butuh review manusia). EXPAND: 2 kolom nullable ao_control_daily
    // (order_ref, order_dicatat_pada = langkah Order kunjungan selesai), tabel baru stok_toko_kunjungan (stok toko saat kunjungan dari riwayat
    // pengambilan). SQL = db/migrations/0043. Tanpa DATABASE_MIGRATION_URL jalankan docs/handover/DDL_ORDER_KUNJUNGAN.sql SEBELUM image.
    nama: "order kunjungan",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('ao_control_daily') AND NOT attisdropped
                 AND attname IN ('order_ref', 'order_dicatat_pada')) = 2
               AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'idx_stok_toko_kunjungan_unik')`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE IF EXISTS ao_control_daily ADD COLUMN IF NOT EXISTS order_ref text, ADD COLUMN IF NOT EXISTS order_dicatat_pada timestamptz;
      CREATE TABLE IF NOT EXISTS stok_toko_kunjungan (
          id               text PRIMARY KEY,
          sales_code       text NOT NULL,
          cust_code        text NOT NULL,
          principle        text NOT NULL,
          tanggal          text NOT NULL,
          kode_barang      text NOT NULL,
          nama_barang      text NOT NULL,
          satuan           text NOT NULL,
          stok             numeric(14,2) NOT NULL,
          rata_bulan       numeric(14,2),
          dibuat_oleh      text NOT NULL,
          diperbarui_pada  timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT stok_toko_kunjungan_stok CHECK (stok >= 0)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_stok_toko_kunjungan_unik ON stok_toko_kunjungan (sales_code, cust_code, principle, tanggal, kode_barang, satuan);
      DO $stk$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE DELETE, TRUNCATE ON stok_toko_kunjungan FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON stok_toko_kunjungan TO accapi_app;
        END IF;
      END $stk$;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-11-16 (tagihan + validasi wajah kunjungan; zona §3 skema — butuh review manusia). EXPAND: 6 kolom nullable ao_control_daily
    // (tagih_status/nominal/alasan/catatan = hasil tagih nota belum lunas; wajah_status/skor = selfie check-in vs acuan) + 2 CHECK NOT VALID,
    // tabel baru wajah_acuan (sidik wajah acuan per salesman). SQL = db/migrations/0044. Tanpa DATABASE_MIGRATION_URL jalankan
    // docs/handover/DDL_TAGIHAN_WAJAH.sql SEBELUM image.
    nama: "tagihan wajah kunjungan",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('ao_control_daily') AND NOT attisdropped
                 AND attname IN ('tagih_status', 'tagih_nominal', 'tagih_alasan', 'tagih_catatan', 'wajah_status', 'wajah_skor')) = 6
               AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ao_control_daily_tagih')
               AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ao_control_daily_wajah')
               AND to_regclass('wajah_acuan') IS NOT NULL`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE IF EXISTS ao_control_daily
          ADD COLUMN IF NOT EXISTS tagih_status text,
          ADD COLUMN IF NOT EXISTS tagih_nominal numeric(18,2),
          ADD COLUMN IF NOT EXISTS tagih_alasan text,
          ADD COLUMN IF NOT EXISTS tagih_catatan text,
          ADD COLUMN IF NOT EXISTS wajah_status text,
          ADD COLUMN IF NOT EXISTS wajah_skor double precision;
      DO $tgh$ BEGIN
        IF to_regclass('ao_control_daily') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ao_control_daily_tagih') THEN
          ALTER TABLE ao_control_daily ADD CONSTRAINT ao_control_daily_tagih CHECK (
            (tagih_status IS NULL AND tagih_nominal IS NULL AND tagih_alasan IS NULL)
            OR (tagih_status = 'tertagih' AND tagih_nominal > 0 AND tagih_alasan IS NULL)
            OR (tagih_status = 'tidak_tertagih' AND tagih_nominal IS NULL AND btrim(coalesce(tagih_alasan, '')) <> '')
          ) NOT VALID;
        END IF;
        IF to_regclass('ao_control_daily') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ao_control_daily_wajah') THEN
          ALTER TABLE ao_control_daily ADD CONSTRAINT ao_control_daily_wajah CHECK (
            wajah_status IS NULL OR wajah_status IN ('cocok', 'beda', 'tanpa_wajah', 'acuan_baru', 'tidak_terbaca')
          ) NOT VALID;
        END IF;
      END $tgh$;
      CREATE TABLE IF NOT EXISTS wajah_acuan (
          sales_code   text PRIMARY KEY,
          sidik        double precision[] NOT NULL,
          foto_url     text NOT NULL,
          sumber       text NOT NULL,
          dibuat_pada  timestamptz NOT NULL DEFAULT now(),
          dibuat_oleh  text,
          CONSTRAINT wajah_acuan_sidik CHECK (cardinality(sidik) = 128),
          CONSTRAINT wajah_acuan_sumber CHECK (sumber IN ('checkin'))
      );
      DO $wjh$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON wajah_acuan TO accapi_app;
        END IF;
      END $wjh$;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-11-17 (limit pelanggan "Hendra", owner; zona §3 skema — butuh review manusia). EXPAND: tabel baru limit_hendra_ubah
    // (peristiwa perubahan limit pelanggan Hendra, lama/baru) + limit_menit_simpan (simpanan per menit, penentu impor massal);
    // lib/pelanggan-hendra. SQL = db/migrations/0045. Tanpa DATABASE_MIGRATION_URL jalankan docs/handover/DDL_LIMIT_HENDRA.sql SEBELUM image.
    nama: "limit hendra",
    sudahAda: `SELECT 1 WHERE to_regclass('limit_hendra_ubah') IS NOT NULL AND to_regclass('limit_menit_simpan') IS NOT NULL
               AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'idx_limit_hendra_ubah_simpanan')`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS limit_hendra_ubah (
          id              bigserial PRIMARY KEY,
          customer_id     bigint NOT NULL,
          customer_no     text NOT NULL,
          last_update     text NOT NULL,
          lama            jsonb NOT NULL,
          baru            jsonb NOT NULL,
          dipulihkan_ke   jsonb,
          status          text NOT NULL DEFAULT 'baru',
          alasan          text,
          dicatat_pada    timestamptz NOT NULL DEFAULT now(),
          diputuskan_pada timestamptz,
          CONSTRAINT limit_hendra_ubah_status CHECK (status IN ('baru', 'diproses', 'dipulihkan', 'dibiarkan', 'dilewati', 'sistem'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_limit_hendra_ubah_simpanan ON limit_hendra_ubah (customer_id, last_update);
      CREATE INDEX IF NOT EXISTS idx_limit_hendra_ubah_status ON limit_hendra_ubah (status, id);
      CREATE TABLE IF NOT EXISTS limit_menit_simpan (
          menit   text PRIMARY KEY,
          jumlah  integer NOT NULL DEFAULT 0
      );
      DO $lh$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE DELETE, TRUNCATE ON limit_hendra_ubah, limit_menit_simpan FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON limit_hendra_ubah, limit_menit_simpan TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE limit_hendra_ubah_id_seq TO accapi_app;
        END IF;
      END $lh$;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-11-25 (jejak unggahan Pelunasan untuk Hermes, pemilik; zona §3 skema — butuh review manusia). EXPAND: tabel baru
    // pelunasan_unggah (ringkasan per baris berkas + status + nomor pelunasan; POST/PATCH /api/pelunasan/unggah, dibaca hermes_ro).
    // SQL = db/migrations/0046. Tanpa DATABASE_MIGRATION_URL jalankan berkas itu sebagai owner SEBELUM image.
    nama: "pelunasan unggah",
    sudahAda: `SELECT 1 WHERE to_regclass('pelunasan_unggah') IS NOT NULL
               AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'idx_pelunasan_unggah_tanggal')`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS pelunasan_unggah (
          id            text PRIMARY KEY,
          database_id   text NOT NULL,
          tanggal       date NOT NULL,
          nama_berkas   text NOT NULL,
          dibuat_oleh   text NOT NULL,
          dibuat_pada   timestamptz NOT NULL DEFAULT now(),
          dikirim_pada  timestamptz,
          baris         jsonb NOT NULL,
          CONSTRAINT pelunasan_unggah_baris_array CHECK (jsonb_typeof(baris) = 'array')
      );
      CREATE INDEX IF NOT EXISTS idx_pelunasan_unggah_tanggal ON pelunasan_unggah (database_id, tanggal);
      DO $pu$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE DELETE, TRUNCATE ON pelunasan_unggah FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON pelunasan_unggah TO accapi_app;
        END IF;
      END $pu$;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-12-11 (tagih per nota + Form Tagihan, owner; zona §3 skema — butuh review manusia). EXPAND: 5 kolom nullable ao_control_daily
    // (tagih_nota/cara/foto_url/giro_nomor/giro_jatuh_tempo) + CHECK NOT VALID, tabel baru form_tagihan + form_tagihan_nota.
    // SQL = db/migrations/0047. Tanpa DATABASE_MIGRATION_URL jalankan berkas itu sebagai owner SEBELUM image.
    nama: "tagihan per nota",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('ao_control_daily') AND NOT attisdropped
                 AND attname IN ('tagih_nota', 'tagih_cara', 'tagih_foto_url', 'tagih_giro_nomor', 'tagih_giro_jatuh_tempo')) = 5
               AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ao_control_daily_tagih_bayar')
               AND to_regclass('form_tagihan') IS NOT NULL AND to_regclass('form_tagihan_nota') IS NOT NULL`,
    sql: `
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
    `,
  },
  {
    // 2026-12-12 (mode luring kunjungan, owner; zona §3 skema — butuh review manusia). EXPAND: 2 kolom nullable ao_control_daily
    // (checkin_terkirim_at, checkout_terkirim_at) = jam server saat kiriman luring tiba. SQL = db/migrations/0048.
    nama: "kunjungan luring",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('ao_control_daily') AND NOT attisdropped
                 AND attname IN ('checkin_terkirim_at', 'checkout_terkirim_at')) = 2`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS checkin_terkirim_at timestamp;
      ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS checkout_terkirim_at timestamp;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-12-19 (alasan wajib kunjungan luar rute, owner; zona §3 skema — butuh review manusia). EXPAND: 2 kolom nullable
    // kunjungan_luar_rute (alasan, alasan_catatan). SQL = db/migrations/0049.
    nama: "alasan luar rute",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE attrelid = to_regclass('kunjungan_luar_rute') AND NOT attisdropped
                 AND attname IN ('alasan', 'alasan_catatan')) = 2`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE kunjungan_luar_rute ADD COLUMN IF NOT EXISTS alasan text;
      ALTER TABLE kunjungan_luar_rute ADD COLUMN IF NOT EXISTS alasan_catatan text;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-12-19 (akses maksimal 1 detik, owner). EMPAT INDEKS saja, tanpa kolom/batasan: kode benar dengan atau tanpa indeks ini, jadi
    // galat = PERINGATAN (DO ... EXCEPTION), tidak mematikan container; dicoba lagi tiap start sampai keempatnya ada. SQL = db/migrations/0050.
    nama: "indeks percepatan",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_indexes WHERE schemaname = current_schema()
                 AND indexname IN ('idx_item_no', 'idx_sales_invoice_belum_lunas', 'idx_customer_no_baku', 'idx_customer_kode_dasar')) = 4`,
    sql: `
      SET lock_timeout = '5s';
      DO $idx$ BEGIN
        CREATE INDEX IF NOT EXISTS idx_item_no ON item (no);
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'indeks idx_item_no belum terpasang: %', SQLERRM;
      END $idx$;
      DO $idx$ BEGIN
        CREATE INDEX IF NOT EXISTS idx_sales_invoice_belum_lunas ON sales_invoice (customer_no) WHERE outstanding > 0.5;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'indeks idx_sales_invoice_belum_lunas belum terpasang: %', SQLERRM;
      END $idx$;
      DO $idx$ BEGIN
        CREATE INDEX IF NOT EXISTS idx_customer_no_baku ON customer ((upper(btrim("customerNo"))));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'indeks idx_customer_no_baku belum terpasang: %', SQLERRM;
      END $idx$;
      DO $idx$ BEGIN
        CREATE INDEX IF NOT EXISTS idx_customer_kode_dasar ON customer ((regexp_replace(upper(btrim("customerNo")), '-[^-]+$', '')));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'indeks idx_customer_kode_dasar belum terpasang: %', SQLERRM;
      END $idx$;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-12-19 (Rekap Promo rentang panjang, owner; zona §3 skema + jalur sinkron — butuh review manusia). EXPAND: 1 kolom nullable tanpa
    // default di sales_invoice (katalog saja). lib/sync.ts menulisnya, jadi wajib ada SEBELUM server jalan. SQL = db/migrations/0051.
    nama: "cabang faktur",
    sudahAda: `SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('sales_invoice') AND NOT attisdropped AND attname = 'cabang_faktur'`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE sales_invoice ADD COLUMN IF NOT EXISTS cabang_faktur text;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-12-21 (P0.4 Pembayaran, owner; zona §3 skema — butuh review manusia). EXPAND: 1 kolom jsonb nullable tanpa default di
    // ao_control_daily (katalog saja). lib/form-kontrol/db.ts menulisnya, jadi wajib ada SEBELUM server jalan. SQL = db/migrations/0052.
    nama: "tagih pembayaran",
    sudahAda: `SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('ao_control_daily') AND NOT attisdropped AND attname = 'tagih_pembayaran'`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS tagih_pembayaran jsonb;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-12-22 (P0.4 tahap 3, owner; zona §3 skema + uang — butuh review manusia). EXPAND: 2 kolom nullable (kasir_setoran.rincian,
    // kasir_selisih_catatan.laporan) + 2 tabel jejak kasus append-only (trigger + REVOKE di sini). lib/kasir/hari.ts membacanya, jadi wajib ada
    // SEBELUM server jalan. sudahAda lewat katalog (tanpa hak tabel). SQL = db/migrations/0053.
    nama: "kasir tiga sumber",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE NOT attisdropped AND ((attrelid = to_regclass('kasir_setoran') AND attname = 'rincian')
                 OR (attrelid = to_regclass('kasir_selisih_catatan') AND attname = 'laporan'))) = 2
               AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('kasir_setoran') AND conname = 'kasir_setoran_rincian')
               AND (SELECT count(*) FROM pg_indexes WHERE schemaname = current_schema() AND indexname IN ('uq_kasir_kasus_nomor', 'idx_kasir_kasus_hari',
                 'idx_kasir_kasus_event_kasus', 'uq_kasir_kasus_event_selesai')) = 4
               AND (SELECT count(*) FROM pg_trigger WHERE tgrelid IN (to_regclass('kasir_kasus'), to_regclass('kasir_kasus_event')) AND NOT tgisinternal) = 4`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE kasir_setoran ADD COLUMN IF NOT EXISTS rincian jsonb;
      ALTER TABLE kasir_selisih_catatan ADD COLUMN IF NOT EXISTS laporan numeric(18,2);
      CREATE TABLE IF NOT EXISTS kasir_kasus (
          id            bigserial PRIMARY KEY,
          nomor         text NOT NULL,
          tanggal       date NOT NULL,
          database_id   text NOT NULL,
          orang         text NOT NULL,
          pelunasan_id  bigint,
          jenis         text NOT NULL,
          nominal       numeric(18,2) NOT NULL,
          pic           text NOT NULL,
          rincian       jsonb NOT NULL,
          dibuat_oleh   text NOT NULL,
          dibuat_pada   timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT uq_kasir_kasus_nomor UNIQUE (nomor),
          CONSTRAINT kasir_kasus_nomor CHECK (nomor ~ '^KASUS-[0-9]{4}-[0-9]{5,}$'),
          CONSTRAINT kasir_kasus_jenis CHECK (jenis IN ('selisih_setoran', 'posting_terlambat', 'metode_beda', 'tak_teralokasi')
              AND (jenis = 'tak_teralokasi') = (pelunasan_id IS NOT NULL)),
          CONSTRAINT kasir_kasus_pic CHECK (pic IN ('incaso', 'finance')),
          CONSTRAINT kasir_kasus_isi CHECK (nominal <> 0 AND btrim(database_id) <> '' AND btrim(dibuat_oleh) <> '' AND jsonb_typeof(rincian) = 'object')
      );
      CREATE INDEX IF NOT EXISTS idx_kasir_kasus_hari ON kasir_kasus (database_id, tanggal);
      CREATE TABLE IF NOT EXISTS kasir_kasus_event (
          id        bigserial PRIMARY KEY,
          kasus_id  bigint NOT NULL,
          jenis     text NOT NULL,
          alasan    text NOT NULL,
          oleh      text NOT NULL,
          pada      timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT kasir_kasus_event_kasus_fk FOREIGN KEY (kasus_id) REFERENCES kasir_kasus (id),
          CONSTRAINT kasir_kasus_event_jenis CHECK (jenis IN ('catatan', 'selesai', 'selesai_otomatis')),
          CONSTRAINT kasir_kasus_event_alasan CHECK (char_length(btrim(alasan)) >= 15 AND btrim(oleh) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_kasir_kasus_event_kasus ON kasir_kasus_event (kasus_id, id);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_kasir_kasus_event_selesai ON kasir_kasus_event (kasus_id) WHERE jenis <> 'catatan';
      DO $k3$ DECLARE t text; BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'kasir_setoran'::regclass AND conname = 'kasir_setoran_rincian') THEN
          ALTER TABLE kasir_setoran ADD CONSTRAINT kasir_setoran_rincian CHECK (rincian IS NULL OR jsonb_typeof(rincian) = 'array');
        END IF;
        -- Fungsi milik DDL_K1A.sql; dibuat di sini hanya bila belum ada (tidak menimpa milik role lain).
        IF to_regprocedure('kasir_append_only()') IS NULL THEN
          CREATE FUNCTION kasir_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
          BEGIN
              RAISE EXCEPTION 'K1a: % append-only — % ditolak (koreksi = baris baru)', TG_TABLE_NAME, TG_OP
                  USING ERRCODE = 'restrict_violation';
          END $fn$;
        END IF;
        FOREACH t IN ARRAY ARRAY['kasir_kasus', 'kasir_kasus_event'] LOOP
          EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION kasir_append_only()', t, t);
          EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only()', t, t);
        END LOOP;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE UPDATE, DELETE, TRUNCATE ON kasir_kasus, kasir_kasus_event FROM accapi_app;
          GRANT SELECT, INSERT ON kasir_kasus, kasir_kasus_event TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE kasir_kasus_id_seq, kasir_kasus_event_id_seq TO accapi_app;
        END IF;
      END $k3$;
      RESET lock_timeout;
    `,
  },
  {
    // 2026-12-22 (P0.4 tahap 4A, owner; zona §3 skema + uang — butuh review manusia). EXPAND: 2 kolom nullable kasir_pelunasan (cheque_no, cheque_date),
    // tabel giro_event append-only, dan jenis kasus giro_ditolak. lib/kasir/{baca-pelunasan,giro-db} membacanya, jadi wajib ada SEBELUM server
    // jalan. sudahAda lewat katalog. SQL = db/migrations/0054.
    nama: "daftar giro",
    sudahAda: `SELECT 1 WHERE (SELECT count(*) FROM pg_attribute WHERE NOT attisdropped AND attrelid = to_regclass('kasir_pelunasan')
                 AND attname IN ('cheque_no', 'cheque_date')) = 2
               AND (SELECT count(*) FROM pg_trigger WHERE tgrelid = to_regclass('giro_event') AND NOT tgisinternal) = 2
               AND EXISTS (SELECT 1 FROM pg_constraint WHERE CASE WHEN conrelid = to_regclass('kasir_kasus') AND conname = 'kasir_kasus_jenis'
                 THEN pg_get_constraintdef(oid) LIKE '%giro_ditolak%' END)`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE kasir_pelunasan ADD COLUMN IF NOT EXISTS cheque_no text;
      ALTER TABLE kasir_pelunasan ADD COLUMN IF NOT EXISTS cheque_date date;
      CREATE TABLE IF NOT EXISTS giro_event (
          id       bigserial PRIMARY KEY,
          kunci    text NOT NULL,
          jenis    text NOT NULL,
          tanggal  date NOT NULL,
          bank     text,
          alasan   text,
          lembar   jsonb NOT NULL,
          oleh     text NOT NULL,
          pada     timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT giro_event_jenis CHECK (jenis IN ('disetor', 'cair', 'ditolak', 'batal') AND (jenis = 'disetor') = (bank IS NOT NULL)),
          CONSTRAINT giro_event_alasan CHECK (jenis NOT IN ('ditolak', 'batal') OR char_length(btrim(coalesce(alasan, ''))) >= 15),
          CONSTRAINT giro_event_isi CHECK (btrim(kunci) <> '' AND btrim(oleh) <> '' AND jsonb_typeof(lembar) = 'object')
      );
      DO $g4$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE CASE WHEN conrelid = 'kasir_kasus'::regclass AND conname = 'kasir_kasus_jenis'
            THEN pg_get_constraintdef(oid) LIKE '%giro_ditolak%' END) THEN
          ALTER TABLE kasir_kasus DROP CONSTRAINT IF EXISTS kasir_kasus_jenis;
          ALTER TABLE kasir_kasus ADD CONSTRAINT kasir_kasus_jenis CHECK (jenis IN ('selisih_setoran', 'posting_terlambat', 'metode_beda', 'tak_teralokasi',
              'giro_ditolak') AND (jenis = 'tak_teralokasi') = (pelunasan_id IS NOT NULL));
        END IF;
        CREATE OR REPLACE TRIGGER trg_giro_event_append_only BEFORE UPDATE OR DELETE ON giro_event FOR EACH ROW EXECUTE FUNCTION kasir_append_only();
        CREATE OR REPLACE TRIGGER trg_giro_event_no_truncate BEFORE TRUNCATE ON giro_event FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only();
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE UPDATE, DELETE, TRUNCATE ON giro_event FROM accapi_app;
          GRANT SELECT, INSERT ON giro_event TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE giro_event_id_seq TO accapi_app;
        END IF;
      END $g4$;
      RESET lock_timeout;
    `,
  },
  {
    // Item Super dari Accurate (owner 22 Des 2026; db/migrations/0055_item_super_accurate.sql).
    nama: "item super dari accurate",
    sudahAda: `SELECT 1 WHERE to_regclass('omzet_barang_hari') IS NOT NULL AND to_regclass('omzet_hari_status') IS NOT NULL
               AND EXISTS (SELECT 1 FROM pg_constraint WHERE CASE WHEN conrelid = to_regclass('item_super') AND conname = 'item_super_channel'
                 THEN pg_get_constraintdef(oid) LIKE '%OFFICE%' END)`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS omzet_barang_hari (
          tanggal     date NOT NULL,
          cabang      text NOT NULL,
          salesman_id bigint NOT NULL,
          customer_no text NOT NULL,
          item_no     text NOT NULL,
          dpp         numeric(18,2) NOT NULL,
          qty         numeric NOT NULL,
          faktur      integer NOT NULL,
          CONSTRAINT omzet_barang_hari_pkey PRIMARY KEY (tanggal, cabang, salesman_id, customer_no, item_no)
      );
      CREATE INDEX IF NOT EXISTS idx_obh_toko ON omzet_barang_hari (customer_no, tanggal);
      CREATE TABLE IF NOT EXISTS omzet_hari_status (
          tanggal       date PRIMARY KEY,
          faktur        integer NOT NULL,
          tanpa_rincian integer NOT NULL,
          sidik         text NOT NULL,
          dihitung_pada timestamptz NOT NULL
      );
      DO $is$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE CASE WHEN conrelid = 'item_super'::regclass AND conname = 'item_super_channel'
            THEN pg_get_constraintdef(oid) LIKE '%OFFICE%' END) THEN
          ALTER TABLE item_super DROP CONSTRAINT IF EXISTS item_super_channel;
          ALTER TABLE item_super ADD CONSTRAINT item_super_channel CHECK (channel IN ('GT', 'MT', 'NKA', 'OFFICE'));
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE TRUNCATE ON omzet_barang_hari, omzet_hari_status FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON omzet_barang_hari, omzet_hari_status TO accapi_app;
        END IF;
      END $is$;
      RESET lock_timeout;
    `,
  },
  {
    // Stok sebelum hasil, kondisi toko, cek outlet, permintaan retur, owner 22 Des 2026 (db/migrations/0056_kunjungan_stok_retur.sql).
    nama: "kunjungan stok dan retur",
    sudahAda: `SELECT 1 WHERE to_regclass('retur_kunjungan') IS NOT NULL AND to_regclass('idx_cek_outlet_unik') IS NOT NULL
               AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('ao_control_daily') AND conname = 'ao_control_daily_kunjungan')
               AND (SELECT count(*) FROM pg_attribute WHERE NOT attisdropped AND attrelid = to_regclass('stok_toko_kunjungan') AND attname IN ('harga_satuan', 'saran')) = 2`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS stok_dicatat_pada timestamptz;
      ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS stok_lewat text;
      ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS kondisi_toko text;
      ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS kondisi_catatan text;
      ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS tujuan text;
      ALTER TABLE stok_toko_kunjungan ADD COLUMN IF NOT EXISTS harga_satuan numeric(18,4);
      ALTER TABLE stok_toko_kunjungan ADD COLUMN IF NOT EXISTS saran numeric(14,2);
      CREATE TABLE IF NOT EXISTS cek_outlet_kunjungan (
          id          text PRIMARY KEY,
          sales_code  text NOT NULL,
          cust_code   text NOT NULL,
          principle   text NOT NULL,
          tanggal     text NOT NULL,
          isi         jsonb NOT NULL,
          dibuat_oleh text NOT NULL,
          diperbarui_pada timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT cek_outlet_kunjungan_isi CHECK (jsonb_typeof(isi) = 'array')
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_cek_outlet_unik ON cek_outlet_kunjungan (sales_code, cust_code, principle, tanggal);
      CREATE TABLE IF NOT EXISTS retur_kunjungan (
          id               text PRIMARY KEY,
          sales_code       text NOT NULL,
          cust_code        text NOT NULL,
          cust_name        text NOT NULL,
          principle        text NOT NULL,
          tanggal          text NOT NULL,
          kode_barang      text NOT NULL,
          nama_barang      text NOT NULL,
          satuan           text NOT NULL,
          jumlah           numeric(14,2) NOT NULL,
          kondisi          text NOT NULL,
          keterangan       text,
          batch            text,
          kedaluwarsa      date,
          foto_url         text NOT NULL,
          kandidat_faktur  text[] NOT NULL DEFAULT '{}',
          status           text NOT NULL DEFAULT 'diajukan',
          jumlah_disetujui numeric(14,2),
          catatan_putusan  text,
          diputus_oleh     text,
          diputus_pada     timestamptz,
          dibuat_oleh      text NOT NULL,
          dibuat_pada      timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT retur_kunjungan_jumlah CHECK (jumlah > 0),
          CONSTRAINT retur_kunjungan_kondisi CHECK (kondisi IN ('rusak', 'kedaluwarsa', 'hampir_kedaluwarsa', 'salah_kirim', 'tidak_laku', 'lainnya')),
          CONSTRAINT retur_kunjungan_putusan CHECK (
              (status = 'diajukan' AND jumlah_disetujui IS NULL AND diputus_oleh IS NULL)
              OR (status = 'dibatalkan' AND jumlah_disetujui IS NULL)
              OR (status = 'disetujui' AND jumlah_disetujui = jumlah AND diputus_oleh IS NOT NULL)
              OR (status = 'sebagian' AND jumlah_disetujui > 0 AND jumlah_disetujui < jumlah AND diputus_oleh IS NOT NULL)
              OR (status = 'ditolak' AND jumlah_disetujui = 0 AND diputus_oleh IS NOT NULL AND char_length(btrim(coalesce(catatan_putusan, ''))) >= 5))
      );
      CREATE INDEX IF NOT EXISTS idx_retur_kunjungan_status ON retur_kunjungan (status, dibuat_pada);
      CREATE INDEX IF NOT EXISTS idx_retur_kunjungan_toko ON retur_kunjungan (sales_code, cust_code, principle, tanggal);
      DO $ks$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'ao_control_daily'::regclass AND conname = 'ao_control_daily_kunjungan') THEN
          ALTER TABLE ao_control_daily ADD CONSTRAINT ao_control_daily_kunjungan CHECK (
              (stok_lewat IS NULL OR stok_lewat IN ('toko_tutup', 'menolak', 'khusus_tagih', 'cek_outlet'))
              AND (tujuan IS NULL OR tujuan = 'cek_outlet')
              AND (kondisi_toko IS NULL OR kondisi_toko IN ('tutup_sementara', 'libur_rutin', 'pemilik_tidak_ada', 'pindah', 'ganti_pemilik', 'tutup_permanen',
                  'alamat_tidak_ditemukan', 'menolak_kunjungan', 'kendala_akses')));
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE DELETE, TRUNCATE ON cek_outlet_kunjungan, retur_kunjungan FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON cek_outlet_kunjungan, retur_kunjungan TO accapi_app;
        END IF;
      END $ks$;
      RESET lock_timeout;
    `,
  },
  {
    // Pengganti sementara, kalender kerja, usulan frekuensi, peluang jual, owner 22 Des 2026 (db/migrations/0057_sales_lapangan.sql).
    nama: "sales lapangan",
    sudahAda: `SELECT 1 WHERE to_regclass('pengganti_kunjungan') IS NOT NULL AND to_regclass('kalender_kerja') IS NOT NULL AND to_regclass('usulan_frekuensi') IS NOT NULL AND to_regclass('idx_peluang_sales') IS NOT NULL
               AND (SELECT count(*) FROM pg_attribute WHERE NOT attisdropped AND attrelid = to_regclass('ao_control_daily') AND attname IN ('petugas_id', 'petugas_nama')) = 2`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS petugas_id text;
      ALTER TABLE ao_control_daily ADD COLUMN IF NOT EXISTS petugas_nama text;
      CREATE TABLE IF NOT EXISTS pengganti_kunjungan (
          id           text PRIMARY KEY,
          sales_code   text NOT NULL,
          petugas_id   text NOT NULL,
          petugas_kode text NOT NULL,
          petugas_nama text NOT NULL,
          dari         date NOT NULL,
          sampai       date NOT NULL,
          alasan       text NOT NULL,
          dibuat_oleh  text NOT NULL,
          dibuat_pada  timestamptz NOT NULL DEFAULT now(),
          dicabut_oleh text,
          dicabut_pada timestamptz,
          CONSTRAINT pengganti_kunjungan_masa CHECK (sampai >= dari AND sampai - dari <= 30),
          CONSTRAINT pengganti_kunjungan_orang CHECK (petugas_kode <> sales_code),
          CONSTRAINT pengganti_kunjungan_alasan CHECK (alasan IN ('sakit', 'cuti', 'izin', 'kosong'))
      );
      CREATE INDEX IF NOT EXISTS idx_pengganti_petugas ON pengganti_kunjungan (petugas_id, sampai) WHERE dicabut_pada IS NULL;
      CREATE INDEX IF NOT EXISTS idx_pengganti_sales ON pengganti_kunjungan (sales_code, sampai);
      CREATE TABLE IF NOT EXISTS kalender_kerja (
          id          bigserial PRIMARY KEY,
          tanggal     date NOT NULL,
          principle   text NOT NULL DEFAULT '',
          kerja       boolean NOT NULL,
          keterangan  text NOT NULL,
          dibuat_oleh text NOT NULL,
          dibuat_pada timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT kalender_kerja_ket CHECK (char_length(btrim(keterangan)) >= 3)
      );
      CREATE INDEX IF NOT EXISTS idx_kalender_kerja ON kalender_kerja (tanggal, principle, id DESC);
      CREATE TABLE IF NOT EXISTS usulan_frekuensi (
          id           text PRIMARY KEY,
          sales_code   text NOT NULL,
          cust_code    text NOT NULL,
          cust_name    text NOT NULL,
          principle    text NOT NULL,
          periode      text NOT NULL,
          sekarang     integer NOT NULL,
          usulan       integer NOT NULL,
          bukti        jsonb NOT NULL,
          putusan      text NOT NULL,
          catatan      text,
          diputus_oleh text NOT NULL,
          diputus_pada timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT usulan_frekuensi_putusan CHECK (putusan IN ('disetujui', 'ditolak')),
          CONSTRAINT usulan_frekuensi_unik UNIQUE (sales_code, cust_code, principle, periode)
      );
      CREATE TABLE IF NOT EXISTS peluang_jual (
          id            text PRIMARY KEY,
          periode       text NOT NULL,
          kode_toko     text NOT NULL,
          cust_name     text NOT NULL,
          principle     text NOT NULL,
          customer_no   text NOT NULL,
          sales_code    text,
          skor          integer NOT NULL,
          faktor        jsonb NOT NULL,
          barang        jsonb NOT NULL,
          status        text NOT NULL DEFAULT 'menunggu_bd',
          catatan       text,
          diubah_oleh   text,
          dibuat_pada   timestamptz NOT NULL DEFAULT now(),
          diubah_pada   timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT peluang_jual_skor CHECK (skor BETWEEN 0 AND 100),
          CONSTRAINT peluang_jual_status CHECK (status IN ('menunggu_bd', 'diteruskan', 'ditawarkan', 'berhasil', 'ditolak', 'dibuang')),
          CONSTRAINT peluang_jual_pemilik CHECK (status IN ('menunggu_bd', 'dibuang') OR sales_code IS NOT NULL),
          CONSTRAINT peluang_jual_unik UNIQUE (periode, kode_toko, principle)
      );
      CREATE INDEX IF NOT EXISTS idx_peluang_sales ON peluang_jual (sales_code, status);
      DO $sl$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE DELETE, TRUNCATE ON pengganti_kunjungan, kalender_kerja, usulan_frekuensi, peluang_jual FROM accapi_app;
          REVOKE UPDATE ON kalender_kerja FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON pengganti_kunjungan, usulan_frekuensi, peluang_jual TO accapi_app;
          GRANT SELECT, INSERT ON kalender_kerja TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE kalender_kerja_id_seq TO accapi_app;
        END IF;
      END $sl$;
      RESET lock_timeout;
    `,
  },
  {
    // Kunjungan susulan, insiden gangguan, dokumen manual bernomor, owner 23 Des 2026 (db/migrations/0058_pemulihan.sql).
    nama: "pemulihan",
    sudahAda: `SELECT 1 WHERE to_regclass('kunjungan_susulan') IS NOT NULL AND to_regclass('insiden_gangguan') IS NOT NULL AND to_regclass('dokumen_manual') IS NOT NULL AND to_regclass('idx_dokumen_manual_dicetak') IS NOT NULL`,
    sql: `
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
    `,
  },
  {
    // Persetujuan promo Admin Promo -> SM -> Accounting, owner Q795 (db/migrations/0059_promo_pengajuan.sql).
    nama: "promo_pengajuan",
    sudahAda: `SELECT 1 WHERE to_regclass('promo_pengajuan') IS NOT NULL AND to_regclass('idx_promo_pengajuan_status') IS NOT NULL`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS promo_pengajuan (
          id              bigserial PRIMARY KEY,
          draft_id        text NOT NULL,
          principal       text NOT NULL,
          surat           text[] NOT NULL,
          nama_program    text NOT NULL DEFAULT '',
          versi           integer NOT NULL,
          status          text NOT NULL DEFAULT 'menunggu_sm',
          aturan          jsonb NOT NULL,
          outlet          jsonb NOT NULL DEFAULT '[]'::jsonb,
          peserta         jsonb NOT NULL DEFAULT '{}'::jsonb,
          simulasi        jsonb NOT NULL,
          sidik           text NOT NULL,
          bukti_hash      text NOT NULL,
          diajukan_oleh   text NOT NULL,
          diajukan_nama   text NOT NULL,
          diajukan_pada   timestamptz NOT NULL DEFAULT now(),
          sm_oleh         text,
          sm_nama         text,
          sm_pada         timestamptz,
          accounting_oleh text,
          accounting_nama text,
          accounting_pada timestamptz,
          riwayat         jsonb NOT NULL DEFAULT '[]'::jsonb,
          CONSTRAINT promo_pengajuan_status CHECK (status IN ('menunggu_sm', 'menunggu_accounting', 'disetujui', 'dikembalikan', 'dihentikan', 'diganti')),
          CONSTRAINT promo_pengajuan_isi CHECK (jsonb_typeof(aturan) = 'array' AND jsonb_array_length(aturan) > 0 AND jsonb_typeof(outlet) = 'array' AND jsonb_typeof(riwayat) = 'array' AND cardinality(surat) > 0 AND versi > 0),
          CONSTRAINT promo_pengajuan_sm CHECK ((sm_oleh IS NULL) = (sm_pada IS NULL) AND sm_oleh <> diajukan_oleh AND (status <> 'menunggu_accounting' OR sm_oleh IS NOT NULL)),
          CONSTRAINT promo_pengajuan_accounting CHECK ((accounting_oleh IS NULL) = (accounting_pada IS NULL) AND accounting_oleh <> diajukan_oleh AND accounting_oleh <> sm_oleh),
          CONSTRAINT promo_pengajuan_disetujui CHECK (status NOT IN ('disetujui', 'dihentikan') OR (sm_oleh IS NOT NULL AND accounting_oleh IS NOT NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_promo_pengajuan_draft ON promo_pengajuan (draft_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_promo_pengajuan_status ON promo_pengajuan (status, principal);
      DO $pp$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE DELETE, TRUNCATE ON promo_pengajuan FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON promo_pengajuan TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE promo_pengajuan_id_seq TO accapi_app;
        END IF;
      END $pp$;
      RESET lock_timeout;
    `,
  },
  {
    // Kasus antarbagian P1.5, owner Q37-Q53 (db/migrations/0060_kasus.sql).
    nama: "kasus",
    sudahAda: `SELECT 1 WHERE to_regclass('kasus') IS NOT NULL AND to_regclass('kasus_sapuan') IS NOT NULL AND to_regclass('uq_kasus_bantuan_terbuka') IS NOT NULL
      AND (SELECT count(*) FROM pg_trigger WHERE tgrelid = to_regclass('kasus_event') AND NOT tgisinternal) = 2`,
    sql: `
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
    `,
  },
  {
    // Kamus dan rekonsiliasi KPI P0.6, owner Q285-Q294, Q678, Q1163-Q1166 (db/migrations/0061_kamus_kpi.sql).
    nama: "kamus kpi",
    sudahAda: `SELECT 1 WHERE to_regclass('rencana_kunjungan_hari') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('omzet_barang_hari') AND attname = 'bruto' AND NOT attisdropped)
      AND (SELECT count(*) FROM pg_trigger WHERE tgrelid IN (to_regclass('kpi_pengesahan'), to_regclass('kpi_terbitan')) AND NOT tgisinternal) = 4`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE omzet_barang_hari ADD COLUMN IF NOT EXISTS bruto numeric(18, 2);
      CREATE TABLE IF NOT EXISTS rencana_kunjungan_hari (
          tanggal      date NOT NULL,
          sales_code   text NOT NULL,
          principle    text NOT NULL,
          toko         integer NOT NULL,
          terjadwal    integer NOT NULL,
          target       numeric(18, 2) NOT NULL,
          dicatat_pada timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT rencana_kunjungan_hari_pkey PRIMARY KEY (tanggal, sales_code, principle),
          CONSTRAINT rencana_kunjungan_hari_isi CHECK (toko >= 0 AND terjadwal >= 0 AND terjadwal <= toko AND target >= 0)
      );
      CREATE TABLE IF NOT EXISTS kpi_pengesahan (
          id        bigserial PRIMARY KEY,
          kode      text NOT NULL,
          versi     integer NOT NULL,
          keputusan text NOT NULL,
          isi       jsonb NOT NULL,
          catatan   text NOT NULL DEFAULT '',
          oleh      text NOT NULL,
          nama      text NOT NULL,
          pada      timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT kpi_pengesahan_keputusan CHECK (keputusan IN ('disahkan', 'ditolak') AND (keputusan = 'disahkan' OR char_length(btrim(catatan)) >= 10))
      );
      CREATE INDEX IF NOT EXISTS idx_kpi_pengesahan ON kpi_pengesahan (kode, versi, id);
      CREATE TABLE IF NOT EXISTS kpi_terbitan (
          id       bigserial PRIMARY KEY,
          periode  text NOT NULL,
          ke       integer NOT NULL,
          sampai   date NOT NULL,
          isi      jsonb NOT NULL,
          definisi jsonb NOT NULL,
          catatan  text NOT NULL DEFAULT '',
          oleh     text NOT NULL,
          nama     text NOT NULL,
          pada     timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT uq_kpi_terbitan UNIQUE (periode, ke),
          CONSTRAINT kpi_terbitan_isi CHECK (periode ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND ke >= 1 AND (ke = 1 OR char_length(btrim(catatan)) >= 10))
      );
      DO $kk$ DECLARE t text; BEGIN
        IF to_regprocedure('kasir_append_only()') IS NULL THEN
          CREATE FUNCTION kasir_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
          BEGIN
              RAISE EXCEPTION 'K1a: % append-only — % ditolak (koreksi = baris baru)', TG_TABLE_NAME, TG_OP
                  USING ERRCODE = 'restrict_violation';
          END $fn$;
        END IF;
        FOREACH t IN ARRAY ARRAY['kpi_pengesahan', 'kpi_terbitan'] LOOP
          EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION kasir_append_only()', t, t);
          EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only()', t, t);
        END LOOP;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE UPDATE, DELETE, TRUNCATE ON kpi_pengesahan, kpi_terbitan, rencana_kunjungan_hari FROM accapi_app;
          GRANT SELECT, INSERT ON kpi_pengesahan, kpi_terbitan, rencana_kunjungan_hari TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE kpi_pengesahan_id_seq, kpi_terbitan_id_seq TO accapi_app;
        END IF;
      END $kk$;
      RESET lock_timeout;
    `,
  },
  {
    // Pusat Barang P1.2, owner Q94-Q99, Q155, Q160, Q211, Q460, Q600, Q1157-Q1158 (db/migrations/0062_pusat_barang.sql).
    nama: "pusat barang",
    sudahAda: `SELECT 1 WHERE to_regclass('barang_log') IS NOT NULL AND to_regclass('barang_relasi') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('item') AND attname = 'upc_no' AND NOT attisdropped)
      AND (SELECT count(*) FROM pg_trigger WHERE tgrelid IN (to_regclass('barang_sisa_lama'), to_regclass('barang_log')) AND NOT tgisinternal AND tgname LIKE 'trg_%') = 4`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE item ADD COLUMN IF NOT EXISTS upc_no text;
      CREATE TABLE IF NOT EXISTS barang_sementara (
          id             bigserial PRIMARY KEY,
          kode           text NOT NULL,
          principal      text NOT NULL,
          kode_principal text NOT NULL,
          nama           text NOT NULL,
          barcode        text NOT NULL DEFAULT '',
          satuan         text NOT NULL DEFAULT '',
          isi_karton     numeric,
          harga          numeric(18, 2),
          keterangan     text NOT NULL DEFAULT '',
          status         text NOT NULL DEFAULT 'menunggu',
          item_no        text,
          catatan        text NOT NULL DEFAULT '',
          dibuat_oleh    text NOT NULL,
          dibuat_nama    text NOT NULL,
          dibuat_pada    timestamptz NOT NULL DEFAULT now(),
          diputus_oleh   text,
          diputus_nama   text,
          diputus_pada   timestamptz,
          CONSTRAINT uq_barang_sementara_kode UNIQUE (kode),
          CONSTRAINT barang_sementara_isi CHECK (status IN ('menunggu', 'final', 'batal') AND (isi_karton IS NULL OR isi_karton > 0)
              AND (status <> 'final' OR item_no IS NOT NULL) AND (status = 'menunggu' OR diputus_oleh IS NOT NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_barang_sementara_tunggu ON barang_sementara (principal, kode_principal) WHERE status = 'menunggu';
      CREATE TABLE IF NOT EXISTS barang_kemasan (
          id             bigserial PRIMARY KEY,
          item_no        text NOT NULL,
          principal      text NOT NULL,
          kode_principal text NOT NULL,
          nama           text NOT NULL,
          barcode        text NOT NULL DEFAULT '',
          isi_karton     numeric,
          berlaku_sejak  date NOT NULL,
          status         text NOT NULL DEFAULT 'usulan',
          catatan        text NOT NULL DEFAULT '',
          dibuat_oleh    text NOT NULL,
          dibuat_nama    text NOT NULL,
          dibuat_pada    timestamptz NOT NULL DEFAULT now(),
          diputus_oleh   text,
          diputus_nama   text,
          diputus_pada   timestamptz,
          CONSTRAINT barang_kemasan_isi CHECK (status IN ('usulan', 'sah', 'ditolak') AND (isi_karton IS NULL OR isi_karton > 0) AND (status = 'usulan' OR diputus_oleh IS NOT NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_barang_kemasan ON barang_kemasan (item_no, principal, kode_principal, berlaku_sejak) WHERE status <> 'ditolak';
      CREATE TABLE IF NOT EXISTS barang_ganti_nama (
          id              bigserial PRIMARY KEY,
          item_id         bigint NOT NULL,
          item_no         text NOT NULL,
          nama_lama       text NOT NULL,
          nama_baru       text NOT NULL,
          alasan          text NOT NULL,
          status          text NOT NULL DEFAULT 'usulan',
          catatan         text NOT NULL DEFAULT '',
          hasil           jsonb,
          dibuat_oleh     text NOT NULL,
          dibuat_nama     text NOT NULL,
          dibuat_pada     timestamptz NOT NULL DEFAULT now(),
          disahkan_oleh   text,
          disahkan_nama   text,
          disahkan_pada   timestamptz,
          dijalankan_nama text,
          dijalankan_pada timestamptz,
          diubah_pada     timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT barang_ganti_nama_isi CHECK (status IN ('usulan', 'menunggu_stok', 'dijalankan', 'selesai', 'periksa', 'ditolak', 'batal') AND nama_lama <> nama_baru
              AND (status IN ('usulan', 'ditolak', 'batal') OR disahkan_oleh IS NOT NULL) AND (status NOT IN ('dijalankan', 'selesai', 'periksa') OR dijalankan_pada IS NOT NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_barang_ganti_nama_berjalan ON barang_ganti_nama (item_id) WHERE status IN ('usulan', 'menunggu_stok', 'dijalankan', 'periksa');
      CREATE TABLE IF NOT EXISTS barang_sisa_lama (
          id       bigserial PRIMARY KEY,
          ganti_id bigint NOT NULL REFERENCES barang_ganti_nama (id),
          gudang   text NOT NULL,
          sisa     numeric NOT NULL,
          bersih   boolean NOT NULL,
          catatan  text NOT NULL DEFAULT '',
          oleh     text NOT NULL,
          nama     text NOT NULL,
          pada     timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT barang_sisa_lama_isi CHECK (sisa >= 0 AND btrim(gudang) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_barang_sisa_lama ON barang_sisa_lama (ganti_id, id);
      CREATE TABLE IF NOT EXISTS barang_katalog (
          item_no      text PRIMARY KEY,
          principal    text NOT NULL,
          merek        text NOT NULL DEFAULT '',
          kategori     text NOT NULL DEFAULT '',
          subkategori  text NOT NULL DEFAULT '',
          jenis        text NOT NULL,
          atribut      text NOT NULL DEFAULT '',
          kanal        text NOT NULL DEFAULT '',
          status       text NOT NULL DEFAULT 'usulan',
          diubah_nama  text NOT NULL,
          diubah_pada  timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT barang_katalog_status CHECK (status IN ('usulan', 'sah', 'ditolak'))
      );
      CREATE INDEX IF NOT EXISTS idx_barang_katalog_jenis ON barang_katalog (principal, jenis);
      CREATE TABLE IF NOT EXISTS barang_relasi (
          id               bigserial PRIMARY KEY,
          principal_asal   text NOT NULL,
          jenis_asal       text NOT NULL,
          principal_tujuan text NOT NULL,
          jenis_tujuan     text NOT NULL,
          hubungan         text NOT NULL,
          alasan           text NOT NULL DEFAULT '',
          status           text NOT NULL DEFAULT 'usulan',
          catatan          text NOT NULL DEFAULT '',
          diputus_nama     text,
          diputus_pada     timestamptz,
          dibuat_pada      timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT uq_barang_relasi UNIQUE (principal_asal, jenis_asal, principal_tujuan, jenis_tujuan, hubungan),
          CONSTRAINT barang_relasi_isi CHECK (hubungan IN ('pelengkap', 'pengganti', 'kategori_sama') AND status IN ('usulan', 'sah', 'ditolak') AND (status = 'usulan' OR diputus_nama IS NOT NULL))
      );
      CREATE TABLE IF NOT EXISTS barang_log (
          id      bigserial PRIMARY KEY,
          bagian  text NOT NULL,
          kunci   text NOT NULL,
          aksi    text NOT NULL,
          sebelum jsonb,
          sesudah jsonb,
          alasan  text NOT NULL DEFAULT '',
          oleh    text NOT NULL,
          nama    text NOT NULL,
          pada    timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_barang_log ON barang_log (bagian, kunci, id);
      DO $pb$ DECLARE t text; BEGIN
        IF to_regprocedure('kasir_append_only()') IS NULL THEN
          CREATE FUNCTION kasir_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
          BEGIN
              RAISE EXCEPTION 'K1a: % append-only — % ditolak (koreksi = baris baru)', TG_TABLE_NAME, TG_OP
                  USING ERRCODE = 'restrict_violation';
          END $fn$;
        END IF;
        FOREACH t IN ARRAY ARRAY['barang_sisa_lama', 'barang_log'] LOOP
          EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION kasir_append_only()', t, t);
          EXECUTE format('CREATE OR REPLACE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only()', t, t);
        END LOOP;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE DELETE, TRUNCATE ON barang_sementara, barang_kemasan, barang_ganti_nama, barang_sisa_lama, barang_katalog, barang_relasi, barang_log FROM accapi_app;
          REVOKE UPDATE ON barang_sisa_lama, barang_log FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON barang_sementara, barang_kemasan, barang_ganti_nama, barang_katalog, barang_relasi TO accapi_app;
          GRANT SELECT, INSERT ON barang_sisa_lama, barang_log TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE barang_sementara_id_seq, barang_kemasan_id_seq, barang_ganti_nama_id_seq, barang_sisa_lama_id_seq, barang_relasi_id_seq, barang_log_id_seq TO accapi_app;
        END IF;
      END $pb$;
      RESET lock_timeout;
    `,
  },
  {
    // SuPer AI P1.3, owner Q3-Q5, Q15-Q24, Q31, Q425, Q744-Q750, Q864-Q911 (db/migrations/0063_super_ai.sql).
    nama: "super ai",
    sudahAda: `SELECT 1 WHERE to_regclass('uq_super_ai_panduan_draf') IS NOT NULL AND to_regclass('super_ai_umpan') IS NOT NULL
      AND (SELECT count(*) FROM pg_trigger WHERE tgrelid = to_regclass('super_ai_pemakaian') AND NOT tgisinternal AND tgname LIKE 'trg_%') = 2`,
    sql: `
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
    `,
  },
  {
    // Pelanggan 360 P1.6, owner Q10, Q63-Q67, Q1157-Q1162 (db/migrations/0064_pelanggan_360.sql).
    nama: "pelanggan 360",
    sudahAda: `SELECT 1 WHERE to_regclass('toko_grup') IS NOT NULL AND to_regclass('idx_toko_catatan') IS NOT NULL
      AND (SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'peluang_jual' AND column_name IN ('pengusul', 'pengusul_nama', 'usulan')) = 3`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS toko_grup (
          kode_toko text PRIMARY KEY,
          keputusan text NOT NULL,
          nama_sah  text[] NOT NULL,
          catatan   text NOT NULL DEFAULT '',
          oleh      text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT toko_grup_isi CHECK (keputusan IN ('satu_toko', 'beda_toko') AND btrim(kode_toko) <> '' AND (keputusan = 'beda_toko' OR cardinality(nama_sah) > 0))
      );
      CREATE TABLE IF NOT EXISTS toko_catatan (
          id           bigserial PRIMARY KEY,
          kode_toko    text NOT NULL,
          customer_no  text NOT NULL,
          jenis        text NOT NULL,
          isi          text NOT NULL,
          sumber       text NOT NULL,
          status       text NOT NULL DEFAULT 'aktif',
          oleh         text NOT NULL,
          oleh_nama    text NOT NULL,
          dibuat_pada  timestamptz NOT NULL DEFAULT now(),
          ditarik_nama text,
          ditarik_pada timestamptz,
          CONSTRAINT toko_catatan_isi CHECK (jenis IN ('jam_kunjungan', 'hari_terima', 'jadwal_pesan', 'kemasan', 'produk_dicari', 'kendala_kirim', 'kesepakatan', 'lainnya')
              AND sumber IN ('kunjungan', 'pemilik', 'telepon', 'lainnya') AND status IN ('aktif', 'ditarik') AND (status = 'aktif') = (ditarik_pada IS NULL) AND char_length(btrim(isi)) BETWEEN 5 AND 300)
      );
      CREATE INDEX IF NOT EXISTS idx_toko_catatan ON toko_catatan (kode_toko, id);
      ALTER TABLE peluang_jual ADD COLUMN IF NOT EXISTS pengusul text;
      ALTER TABLE peluang_jual ADD COLUMN IF NOT EXISTS pengusul_nama text;
      ALTER TABLE peluang_jual ADD COLUMN IF NOT EXISTS usulan text;
      DO $p360$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE DELETE, TRUNCATE ON toko_grup, toko_catatan FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON toko_grup, toko_catatan TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE toko_catatan_id_seq TO accapi_app;
        END IF;
      END $p360$;
      RESET lock_timeout;
    `,
  },
  {
    // Analisis Sales P1.4, owner Q70, Q71, Q1011, Q1169 (db/migrations/0065_analisis_sales.sql).
    nama: "analisis sales",
    sudahAda: `SELECT 1 WHERE to_regclass('tindakan_sales') IS NOT NULL AND to_regclass('idx_tindakan_sales_pic') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usulan_frekuensi_tinjau' AND conrelid = to_regclass('usulan_frekuensi'))`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS tindakan_sales (
          id             text PRIMARY KEY,
          sales_code     text NOT NULL,
          sales_name     text NOT NULL,
          principle      text NOT NULL DEFAULT '',
          jenis          text NOT NULL,
          temuan         text NOT NULL DEFAULT '',
          judul          text NOT NULL,
          bukti          text NOT NULL DEFAULT '',
          isi            text NOT NULL,
          pic_id         text NOT NULL,
          pic_nama       text NOT NULL,
          tenggat        date NOT NULL,
          tinjau_mulai   date NOT NULL,
          angka_awal     jsonb,
          angka_akhir    jsonb,
          status         text NOT NULL DEFAULT 'terbuka',
          putaran        integer NOT NULL DEFAULT 1,
          riwayat        jsonb NOT NULL DEFAULT '[]'::jsonb,
          hasil          text,
          hasil_nama     text,
          hasil_pada     timestamptz,
          putusan        text,
          catatan_tinjau text,
          ditinjau_nama  text,
          ditinjau_pada  timestamptz,
          dibuat_oleh    text NOT NULL,
          dibuat_nama    text NOT NULL,
          dibuat_pada    timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT tindakan_sales_isi CHECK (jenis IN ('tugas', 'pendampingan') AND status IN ('terbuka', 'dikerjakan', 'selesai', 'dibatalkan') AND putaran >= 1 AND tinjau_mulai >= tenggat AND btrim(isi) <> ''
              AND (status <> 'dikerjakan' OR hasil IS NOT NULL) AND (status = 'selesai') = (putusan IS NOT NULL) AND (putusan IS NULL OR putusan IN ('berhasil', 'belum_berhasil')))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_tindakan_sales_jalan ON tindakan_sales (sales_code, principle, temuan) WHERE temuan <> '' AND status IN ('terbuka', 'dikerjakan');
      CREATE INDEX IF NOT EXISTS idx_tindakan_sales ON tindakan_sales (sales_code, status);
      CREATE INDEX IF NOT EXISTS idx_tindakan_sales_pic ON tindakan_sales (pic_id) WHERE status = 'terbuka';
      ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS diterapkan_pada date;
      ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS tinjau_putusan text;
      ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS tinjau_catatan text;
      ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS tinjau_oleh text;
      ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS tinjau_pada timestamptz;
      ALTER TABLE usulan_frekuensi ADD COLUMN IF NOT EXISTS tinjau_bukti jsonb;
      DO $p14$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usulan_frekuensi_tinjau' AND conrelid = 'usulan_frekuensi'::regclass) THEN
          ALTER TABLE usulan_frekuensi ADD CONSTRAINT usulan_frekuensi_tinjau CHECK (tinjau_putusan IS NULL OR (tinjau_putusan IN ('pertahankan', 'kembalikan') AND diterapkan_pada IS NOT NULL AND tinjau_pada IS NOT NULL));
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE DELETE, TRUNCATE ON tindakan_sales FROM accapi_app;
          GRANT SELECT, INSERT, UPDATE ON tindakan_sales TO accapi_app;
        END IF;
      END $p14$;
      RESET lock_timeout;
    `,
  },
  {
    // Penutupan harian bertingkat P0.4 tahap 4B, owner Q124, Q125, Q277, Q580, Q581, Q584, Q1090 (db/migrations/0066_tutup_hari.sql).
    nama: "tutup hari bertingkat",
    sudahAda: `SELECT 1 WHERE to_regclass('idx_tutup_hari_event') IS NOT NULL AND to_regclass('idx_ao_date') IS NOT NULL
               AND (SELECT count(*) FROM pg_trigger WHERE tgrelid = to_regclass('tutup_hari_event') AND NOT tgisinternal) = 2`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS tutup_hari_event (
          id       bigserial PRIMARY KEY,
          tanggal  date NOT NULL,
          bagian   text NOT NULL,
          jenis    text NOT NULL,
          alasan   text,
          isi      jsonb,
          oleh     text NOT NULL,
          pada     timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT tutup_hari_event_jenis CHECK (bagian IN ('sales', 'kasir', 'incaso', 'finance', 'accounting') AND jenis IN ('selesai', 'ajukan', 'setuju', 'tolak', 'buka')
              AND (bagian <> 'kasir' OR jenis IN ('ajukan', 'tolak'))),
          CONSTRAINT tutup_hari_event_alasan CHECK (jenis IN ('selesai', 'setuju') OR char_length(btrim(coalesce(alasan, ''))) >= 15),
          CONSTRAINT tutup_hari_event_isi CHECK (btrim(oleh) <> '' AND (jenis IN ('selesai', 'ajukan', 'setuju')) = (isi IS NOT NULL) AND (isi IS NULL OR jsonb_typeof(isi) = 'object')),
          CONSTRAINT tutup_hari_event_tuntas CHECK (jenis <> 'selesai' OR coalesce(isi @? '$.syarat[0]' AND NOT isi @? '$.syarat[*].jumlah ? (@ != 0)', false))
      );
      CREATE INDEX IF NOT EXISTS idx_tutup_hari_event ON tutup_hari_event (tanggal, id);
      -- Kunjungan satu tanggal untuk semua Sales; indeks yang ada diawali sales_code.
      CREATE INDEX IF NOT EXISTS idx_ao_date ON ao_control_daily (date);
      DO $t4b$ BEGIN
        CREATE OR REPLACE TRIGGER trg_tutup_hari_event_append_only BEFORE UPDATE OR DELETE ON tutup_hari_event FOR EACH ROW EXECUTE FUNCTION kasir_append_only();
        CREATE OR REPLACE TRIGGER trg_tutup_hari_event_no_truncate BEFORE TRUNCATE ON tutup_hari_event FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only();
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE UPDATE, DELETE, TRUNCATE ON tutup_hari_event FROM accapi_app;
          GRANT SELECT, INSERT ON tutup_hari_event TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE tutup_hari_event_id_seq TO accapi_app;
        END IF;
      END $t4b$;
      RESET lock_timeout;
    `,
  },
  {
    // Pemeriksaan Tax klaim per berkas, owner 6 Nov 2026, Q236, Q237, A49 (db/migrations/0067_claim_tax_review.sql).
    nama: "pemeriksaan tax klaim",
    sudahAda: `SELECT 1 WHERE to_regclass('uq_claim_tax_review_putusan') IS NOT NULL
               AND (SELECT count(*) FROM pg_trigger WHERE tgrelid = to_regclass('claim_tax_review') AND NOT tgisinternal) = 2`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS claim_tax_review (
          id                   bigserial PRIMARY KEY,
          claim_workflow_id    text NOT NULL REFERENCES claim_workflow (id),
          claim_submission_id  text NOT NULL,
          versi                integer NOT NULL,
          jenis                text NOT NULL,
          sidik                text NOT NULL,
          isi                  jsonb,
          catatan              text,
          oleh                 text NOT NULL,
          oleh_nama            text,
          pada                 timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT claim_tax_review_jenis CHECK (jenis IN ('kirim', 'setujui', 'kembalikan') AND versi >= 1),
          CONSTRAINT claim_tax_review_isi CHECK ((jenis = 'kirim') = (isi IS NOT NULL) AND (isi IS NULL OR coalesce(isi @? '$.items[0]', false))),
          CONSTRAINT claim_tax_review_catatan CHECK (jenis <> 'kembalikan' OR btrim(coalesce(catatan, '')) <> ''),
          CONSTRAINT claim_tax_review_pelaku CHECK (btrim(oleh) <> '' AND btrim(sidik) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_claim_tax_review_workflow ON claim_tax_review (claim_workflow_id, id);
      -- Satu versi = satu pengiriman dan paling banyak satu keputusan (dua klik bersamaan: yang kedua ditolak).
      CREATE UNIQUE INDEX IF NOT EXISTS uq_claim_tax_review_kirim ON claim_tax_review (claim_submission_id, versi) WHERE jenis = 'kirim';
      CREATE UNIQUE INDEX IF NOT EXISTS uq_claim_tax_review_putusan ON claim_tax_review (claim_submission_id, versi) WHERE jenis <> 'kirim';
      DO $tax$ BEGIN
        CREATE OR REPLACE TRIGGER trg_claim_tax_review_append_only BEFORE UPDATE OR DELETE ON claim_tax_review FOR EACH ROW EXECUTE FUNCTION kasir_append_only();
        CREATE OR REPLACE TRIGGER trg_claim_tax_review_no_truncate BEFORE TRUNCATE ON claim_tax_review FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only();
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE UPDATE, DELETE, TRUNCATE ON claim_tax_review FROM accapi_app;
          GRANT SELECT, INSERT ON claim_tax_review TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE claim_tax_review_id_seq TO accapi_app;
        END IF;
      END $tax$;
      RESET lock_timeout;
    `,
  },
  {
    // Pengiriman, bukti terima, dan SRB (owner Q174-Q190, Q1074-Q1079). Kembaran db/migrations/0068_pengiriman_srb.sql.
    nama: "pengiriman dan SRB",
    sudahAda: "SELECT 1 WHERE to_regclass('srb_ambil') IS NOT NULL AND to_regclass('idx_retur_kunjungan_srb') IS NOT NULL",
    sql: `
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
    `,
  },
  {
    // Stok yang bisa dipesan (owner Q168, Q326, Q1064, Q1065). Kembaran db/migrations/0069_stok_order.sql.
    nama: "stok bisa dipesan",
    sudahAda: "SELECT 1 WHERE to_regclass('uq_stok_kosong_terbuka') IS NOT NULL",
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS stok_so (
          so_id         bigint NOT NULL,
          baris_id      bigint NOT NULL,
          so_no         text NOT NULL,
          tanggal       date NOT NULL,
          customer_no   text NOT NULL DEFAULT '',
          toko          text NOT NULL DEFAULT '',
          item_no       text NOT NULL,
          gudang        text NOT NULL DEFAULT '',
          sisa          numeric(18,4) NOT NULL,
          dibaca_pada   timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT stok_so_pkey PRIMARY KEY (so_id, baris_id),
          CONSTRAINT stok_so_sisa CHECK (sisa > 0)
      );
      CREATE INDEX IF NOT EXISTS idx_stok_so_barang ON stok_so (item_no);
      CREATE TABLE IF NOT EXISTS stok_tahan (
          id             bigserial PRIMARY KEY,
          item_no        text NOT NULL,
          jenis          text NOT NULL,
          jumlah         numeric(18,4) NOT NULL,
          alasan         text NOT NULL,
          sampai         date,
          dibuat_oleh    text NOT NULL,
          dibuat_nama    text NOT NULL,
          dibuat_pada    timestamptz NOT NULL DEFAULT now(),
          dilepas_nama   text,
          dilepas_alasan text,
          dilepas_pada   timestamptz,
          CONSTRAINT stok_tahan_isi CHECK (jenis IN ('pemeriksaan', 'cadangan') AND jumlah > 0 AND btrim(alasan) <> '' AND (dilepas_pada IS NULL) = (dilepas_nama IS NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_stok_tahan_aktif ON stok_tahan (item_no) WHERE dilepas_pada IS NULL;
      CREATE TABLE IF NOT EXISTS stok_lepas (
          dokumen text PRIMARY KEY,
          nomor   text NOT NULL,
          aktif   boolean NOT NULL DEFAULT true,
          alasan  text NOT NULL,
          oleh    text NOT NULL,
          nama    text NOT NULL,
          pada    timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT stok_lepas_isi CHECK (btrim(dokumen) <> '' AND btrim(alasan) <> '')
      );
      CREATE TABLE IF NOT EXISTS stok_kurang (
          id            bigserial PRIMARY KEY,
          kunci         text NOT NULL,
          baris         integer NOT NULL,
          item_no       text NOT NULL,
          nama_barang   text NOT NULL,
          branch_id     bigint NOT NULL,
          customer_no   text NOT NULL,
          toko          text NOT NULL,
          pesan         numeric(18,4) NOT NULL,
          kurang        numeric(18,4) NOT NULL,
          harga         numeric(18,6),
          pilihan       text NOT NULL,
          ganti_item    text,
          order_ref     text NOT NULL DEFAULT '',
          status        text NOT NULL DEFAULT 'terbuka',
          dibuat_oleh   text NOT NULL,
          dibuat_nama   text NOT NULL,
          dibuat_pada   timestamptz NOT NULL DEFAULT now(),
          ditutup_nama  text,
          ditutup_pada  timestamptz,
          catatan       text NOT NULL DEFAULT '',
          CONSTRAINT stok_kurang_sekali UNIQUE (kunci, customer_no, order_ref, baris),
          CONSTRAINT stok_kurang_isi CHECK (pesan > 0 AND kurang > 0 AND kurang <= pesan AND (harga IS NULL OR harga > 0) AND pilihan IN ('tunggu', 'gudang', 'menyusul', 'batal', 'ganti')
              AND status IN ('terbuka', 'dipenuhi', 'batal', 'diganti') AND (status = 'terbuka') = (ditutup_pada IS NULL) AND (pilihan <> 'ganti' OR ganti_item IS NOT NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_stok_kurang_status ON stok_kurang (status, dibuat_pada);
      CREATE TABLE IF NOT EXISTS stok_kosong (
          item_no text NOT NULL,
          mulai   timestamptz NOT NULL DEFAULT now(),
          selesai timestamptz,
          CONSTRAINT stok_kosong_pkey PRIMARY KEY (item_no, mulai),
          CONSTRAINT stok_kosong_urut CHECK (selesai IS NULL OR selesai >= mulai)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_stok_kosong_terbuka ON stok_kosong (item_no) WHERE selesai IS NULL;
      DO $stok$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON stok_so, stok_kurang TO accapi_app;
          GRANT SELECT, INSERT, UPDATE ON stok_tahan, stok_lepas, stok_kosong TO accapi_app;
          REVOKE DELETE, TRUNCATE ON stok_tahan, stok_lepas, stok_kosong FROM accapi_app;
          REVOKE TRUNCATE ON stok_so, stok_kurang FROM accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE stok_tahan_id_seq, stok_kurang_id_seq TO accapi_app;
        END IF;
      END $stok$;
      RESET lock_timeout;
    `,
  },
  {
    // Pemeriksaan kredit lintas principal (owner Q1061-Q1063). Kembaran db/migrations/0070_kredit_periksa.sql.
    nama: "kredit periksa",
    sudahAda: "SELECT 1 WHERE to_regclass('idx_kredit_periksa_jejak') IS NOT NULL",
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE invoice_outbox ADD COLUMN IF NOT EXISTS tahan_kredit boolean NOT NULL DEFAULT false;
      CREATE TABLE IF NOT EXISTS kredit_periksa (
          id                bigserial PRIMARY KEY,
          sebab             text NOT NULL,
          status            text NOT NULL,
          customer_no       text NOT NULL,
          kode_toko         text NOT NULL,
          toko              text NOT NULL,
          divisi            text NOT NULL,
          order_ref         text NOT NULL DEFAULT '',
          nilai             numeric(18,2),
          catatan           text NOT NULL,
          bukti_ref         text NOT NULL DEFAULT '',
          bukti_nominal     numeric(18,2),
          bukti_tanggal     date,
          bukti_berkas      text,
          bukti_hasil       text,
          diajukan_oleh     text NOT NULL,
          diajukan_nama     text NOT NULL,
          diajukan_pada     timestamptz NOT NULL DEFAULT now(),
          langkah_pada      timestamptz NOT NULL DEFAULT now(),
          diperiksa_oleh    text,
          diperiksa_nama    text,
          diverifikasi_oleh text,
          diverifikasi_nama text,
          diputus_oleh      text,
          diputus_nama      text,
          diputus_pada      timestamptz,
          alasan            text NOT NULL DEFAULT '',
          pesan             text NOT NULL DEFAULT '',
          izin_nilai        numeric(18,2),
          izin_sampai       date,
          batas_asal        jsonb,
          CONSTRAINT kredit_periksa_isi CHECK (sebab IN ('lintas', 'batas', 'sudah_bayar') AND status IN ('bukti', 'verifikasi', 'putusan', 'diteruskan', 'ditahan', 'pengecualian', 'batal')
              AND btrim(catatan) <> '' AND (bukti_hasil IS NULL OR bukti_hasil IN ('cocok', 'tidak_cocok')) AND (status NOT IN ('bukti', 'verifikasi') OR sebab = 'sudah_bayar')),
          CONSTRAINT kredit_periksa_bukti CHECK (sebab <> 'sudah_bayar' OR (btrim(bukti_ref) <> '' AND bukti_nominal > 0 AND bukti_tanggal IS NOT NULL)),
          CONSTRAINT kredit_periksa_putus CHECK ((status IN ('diteruskan', 'ditahan', 'pengecualian')) = (diputus_pada IS NOT NULL)),
          CONSTRAINT kredit_periksa_izin CHECK (status <> 'pengecualian' OR (sebab <> 'lintas' AND izin_nilai > 0 AND izin_sampai IS NOT NULL AND batas_asal IS NOT NULL AND diputus_oleh <> diajukan_oleh
              AND (sebab <> 'sudah_bayar' OR bukti_hasil = 'cocok')))
      );
      CREATE INDEX IF NOT EXISTS idx_kredit_periksa_status ON kredit_periksa (status, langkah_pada);
      CREATE INDEX IF NOT EXISTS idx_kredit_periksa_order ON kredit_periksa (order_ref) WHERE order_ref <> '';
      CREATE INDEX IF NOT EXISTS idx_kredit_periksa_toko ON kredit_periksa (kode_toko);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_kredit_periksa_order ON kredit_periksa (order_ref) WHERE order_ref <> '' AND status IN ('bukti', 'verifikasi', 'putusan', 'ditahan');
      CREATE UNIQUE INDEX IF NOT EXISTS uq_kredit_periksa_bukti ON kredit_periksa (customer_no, upper(bukti_ref)) WHERE bukti_ref <> '' AND status IN ('bukti', 'verifikasi', 'putusan', 'ditahan');
      CREATE TABLE IF NOT EXISTS kredit_periksa_jejak (
          id         bigserial PRIMARY KEY,
          periksa_id bigint NOT NULL REFERENCES kredit_periksa (id),
          aksi       text NOT NULL,
          status     text NOT NULL,
          isi        text NOT NULL DEFAULT '',
          oleh       text NOT NULL,
          nama       text NOT NULL,
          pada       timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_kredit_periksa_jejak ON kredit_periksa_jejak (periksa_id, id);
      DO $kredit$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE ON kredit_periksa TO accapi_app;
          GRANT SELECT, INSERT ON kredit_periksa_jejak TO accapi_app;
          REVOKE DELETE, TRUNCATE ON kredit_periksa, kredit_periksa_jejak FROM accapi_app;
          REVOKE UPDATE ON kredit_periksa_jejak FROM accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE kredit_periksa_id_seq, kredit_periksa_jejak_id_seq TO accapi_app;
        END IF;
      END $kredit$;
      RESET lock_timeout;
    `,
  },
  {
    // Keluhan pelanggan (owner Q1080, Q777). Kembaran db/migrations/0071_keluhan.sql.
    nama: "keluhan",
    sudahAda: "SELECT 1 WHERE to_regclass('idx_keluhan_event') IS NOT NULL",
    sql: `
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
    `,
  },
  {
    // Kewajiban program per toko (owner Q1092, Q217). Kembaran db/migrations/0072_program_toko.sql.
    nama: "program_toko",
    sudahAda: "SELECT 1 WHERE to_regclass('idx_program_toko_event') IS NOT NULL",
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS program_toko (
          id               uuid PRIMARY KEY,
          nomor            text NOT NULL,
          jenis            text NOT NULL,
          principal        text NOT NULL,
          surat            text NOT NULL,
          nama             text NOT NULL,
          kewajiban        text NOT NULL,
          manfaat          text NOT NULL DEFAULT '',
          bukti_minta      text NOT NULL DEFAULT '',
          tiap_bulan       boolean NOT NULL DEFAULT false,
          dari             date NOT NULL,
          sampai           date NOT NULL,
          target           numeric(18, 2),
          satuan           text,
          barang           text[] NOT NULL DEFAULT '{}',
          dibuat_id        text NOT NULL,
          dibuat_nama      text NOT NULL,
          dibuat_pada      timestamptz NOT NULL,
          dihentikan_pada  timestamptz,
          dihentikan_nama  text,
          dihentikan_sebab text NOT NULL DEFAULT '',
          CONSTRAINT uq_program_toko_nomor UNIQUE (nomor),
          CONSTRAINT program_toko_isi CHECK (nomor ~ '^PRG-[0-9]{4}-[0-9]{5,}$' AND jenis IN ('display', 'listing', 'pembelian', 'sewa', 'event') AND btrim(principal) <> '' AND btrim(surat) <> '' AND btrim(nama) <> '' AND btrim(kewajiban) <> ''),
          CONSTRAINT program_toko_masa CHECK (sampai >= dari AND sampai - dari <= 400),
          CONSTRAINT program_toko_target CHECK (CASE WHEN jenis = 'pembelian' THEN coalesce(target > 0, false) AND coalesce(satuan IN ('RP', 'KRT', 'PCS'), false) AND NOT tiap_bulan ELSE target IS NULL AND satuan IS NULL AND btrim(bukti_minta) <> '' END),
          CONSTRAINT program_toko_henti CHECK ((dihentikan_pada IS NULL) = (dihentikan_nama IS NULL) AND (dihentikan_pada IS NULL OR btrim(dihentikan_sebab) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_program_toko_masa ON program_toko (principal, sampai);
      CREATE TABLE IF NOT EXISTS program_toko_peserta (
          program_id       uuid NOT NULL REFERENCES program_toko (id),
          kode_toko        text NOT NULL,
          nama             text NOT NULL,
          ditambah_pada    timestamptz NOT NULL,
          dikeluarkan_pada timestamptz,
          CONSTRAINT program_toko_peserta_pkey PRIMARY KEY (program_id, kode_toko),
          CONSTRAINT program_toko_peserta_isi CHECK (btrim(kode_toko) <> '' AND btrim(nama) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_program_toko_peserta ON program_toko_peserta (kode_toko) WHERE dikeluarkan_pada IS NULL;
      CREATE TABLE IF NOT EXISTS program_toko_bukti (
          id            uuid PRIMARY KEY,
          program_id    uuid NOT NULL,
          kode_toko     text NOT NULL,
          masa          text NOT NULL DEFAULT '',
          status        text NOT NULL DEFAULT 'menunggu',
          foto_url      text NOT NULL,
          sidik         text NOT NULL,
          mirip         text NOT NULL DEFAULT '',
          keterangan    text NOT NULL DEFAULT '',
          sumber        text NOT NULL,
          sales_code    text,
          dikirim_id    text NOT NULL,
          dikirim_nama  text NOT NULL,
          dikirim_pada  timestamptz NOT NULL,
          diperiksa_id   text,
          diperiksa_nama text,
          diperiksa_pada timestamptz,
          alasan        text NOT NULL DEFAULT '',
          CONSTRAINT fk_program_toko_bukti FOREIGN KEY (program_id, kode_toko) REFERENCES program_toko_peserta (program_id, kode_toko),
          CONSTRAINT uq_program_toko_foto UNIQUE (foto_url),
          CONSTRAINT program_toko_bukti_isi CHECK (masa ~ '^([0-9]{4}-(0[1-9]|1[0-2]))?$' AND sidik ~ '^[0-9a-f]{16}$' AND sumber IN ('kunjungan', 'kantor') AND status IN ('menunggu', 'diterima', 'ditolak')),
          CONSTRAINT program_toko_bukti_periksa CHECK ((status = 'menunggu') = (diperiksa_pada IS NULL) AND (diperiksa_pada IS NULL) = (diperiksa_id IS NULL) AND (diperiksa_id IS NULL OR diperiksa_id <> dikirim_id) AND (status <> 'ditolak' OR btrim(alasan) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_program_toko_bukti ON program_toko_bukti (program_id, kode_toko, masa) WHERE status <> 'ditolak';
      CREATE TABLE IF NOT EXISTS program_toko_event (
          id         bigserial PRIMARY KEY,
          program_id uuid NOT NULL REFERENCES program_toko (id),
          kode_toko  text NOT NULL DEFAULT '',
          aksi       text NOT NULL,
          isi        text NOT NULL DEFAULT '',
          oleh       text NOT NULL,
          nama       text NOT NULL,
          pada       timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS retur_barang (
    retur_id     bigint PRIMARY KEY,
    total        double precision NOT NULL,
    barang       jsonb NOT NULL,
    diambil_pada timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT retur_barang_isi CHECK (jsonb_typeof(barang) = 'array')
);
DO $pt$ BEGIN
        IF to_regprocedure('kasir_append_only()') IS NOT NULL THEN
          CREATE OR REPLACE TRIGGER trg_program_toko_event_append_only BEFORE UPDATE OR DELETE ON program_toko_event FOR EACH ROW EXECUTE FUNCTION kasir_append_only();
          CREATE OR REPLACE TRIGGER trg_program_toko_event_no_truncate BEFORE TRUNCATE ON program_toko_event FOR EACH STATEMENT EXECUTE FUNCTION kasir_append_only();
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE ON program_toko, program_toko_peserta, program_toko_bukti TO accapi_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON retur_barang TO accapi_app;
          GRANT SELECT, INSERT ON program_toko_event TO accapi_app;
          REVOKE DELETE, TRUNCATE ON program_toko, program_toko_peserta, program_toko_bukti, program_toko_event FROM accapi_app;
          REVOKE UPDATE ON program_toko_event FROM accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE program_toko_event_id_seq TO accapi_app;
        END IF;
      END $pt$;
      CREATE INDEX IF NOT EXISTS idx_program_toko_event ON program_toko_event (program_id, id);
      RESET lock_timeout;
    `,
  },
  {
    // Materi jualan yang sah untuk menjawab keberatan toko (owner Q61). Kembaran db/migrations/0073_materi_jualan.sql.
    nama: "materi_jualan",
    sudahAda: "SELECT 1 WHERE to_regclass('idx_materi_jualan') IS NOT NULL",
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS materi_jualan (
          id           uuid PRIMARY KEY,
          principal    text NOT NULL,
          keberatan    text[] NOT NULL,
          judul        text NOT NULL,
          isi          text NOT NULL,
          sumber       text NOT NULL,
          dari         date NOT NULL,
          sampai       date,
          mengganti    uuid REFERENCES materi_jualan (id),
          status       text NOT NULL DEFAULT 'menunggu',
          dibuat_id    text NOT NULL,
          dibuat_nama  text NOT NULL,
          dibuat_pada  timestamptz NOT NULL,
          diputus_id   text,
          diputus_nama text,
          diputus_pada timestamptz,
          alasan       text NOT NULL DEFAULT '',
          CONSTRAINT materi_jualan_isi CHECK (btrim(principal) <> '' AND btrim(judul) <> '' AND btrim(isi) <> '' AND btrim(sumber) <> '' AND cardinality(keberatan) > 0 AND status IN ('menunggu', 'berlaku', 'ditolak', 'dicabut')),
          CONSTRAINT materi_jualan_masa CHECK (sampai IS NULL OR sampai >= dari),
          CONSTRAINT materi_jualan_putus CHECK ((status = 'menunggu') = (diputus_id IS NULL) AND (diputus_id IS NULL) = (diputus_pada IS NULL) AND (status NOT IN ('berlaku', 'ditolak') OR diputus_id <> dibuat_id) AND (status NOT IN ('ditolak', 'dicabut') OR btrim(alasan) <> ''))
      );
      DO $mj$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE ON materi_jualan TO accapi_app;
          REVOKE DELETE, TRUNCATE ON materi_jualan FROM accapi_app;
        END IF;
      END $mj$;
      CREATE INDEX IF NOT EXISTS idx_materi_jualan ON materi_jualan (principal, status);
      RESET lock_timeout;
    `,
  },
  {
    // Alur toko NKA (owner Q1154): jaringan, gudang dan outlet, hubungan kode Accurate, urusan kantor pusat, cek outlet. Kembaran db/migrations/0074_nka.sql.
    nama: "nka",
    sudahAda: "SELECT 1 WHERE to_regclass('idx_nka_cek') IS NOT NULL",
    sql: `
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
    `,
  },
  {
    // Gudang (owner Q148-Q161, Q170-Q173, Q192, Q195): rak, tanggal kedaluwarsa, barang bermasalah, barang datang, hitung stok, dan cermin LPB, pindah gudang, stok. Kembaran db/migrations/0075_gudang.sql.
    nama: "gudang",
    sudahAda: "SELECT 1 WHERE to_regclass('idx_gudang_stok_barang') IS NOT NULL",
    sql: `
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
          tutup       boolean NOT NULL DEFAULT false,
          lepas       boolean NOT NULL DEFAULT false,
          masuk       date NOT NULL,
          sumber      text NOT NULL,
          datang_id   uuid,
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          kirim_id    uuid,
          CONSTRAINT gudang_isi_isi CHECK (sumber IN ('datang', 'hitung', 'periksa', 'letak') AND (jumlah IS NULL) = (sisa IS NULL) AND (jumlah IS NULL OR (jumlah > 0 AND sisa BETWEEN 0 AND jumlah))
              AND (jumlah IS NOT NULL OR (sumber = 'letak' AND rak_id IS NOT NULL)) AND (NOT lepas OR (tutup AND datang_id IS NOT NULL AND sisa > 0)))
      );
      CREATE INDEX IF NOT EXISTS idx_gudang_isi ON gudang_isi (gudang, item_no) WHERE NOT tutup;
      CREATE INDEX IF NOT EXISTS idx_gudang_isi_datang ON gudang_isi (datang_id) WHERE datang_id IS NOT NULL;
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
          berubah_pada timestamptz NOT NULL,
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
    `,
  },
  {
    // Pembagian Incaso (owner 26 Des 2026): sales dan toko yang dipegang tiap Incaso. Kembaran db/migrations/0076_incaso_bagian.sql.
    nama: "incaso_bagian",
    sudahAda: "SELECT 1 WHERE to_regclass('incaso_bagian') IS NOT NULL",
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS incaso_bagian (
          jenis     text NOT NULL,
          kode      text NOT NULL,
          incaso    text,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT incaso_bagian_pkey PRIMARY KEY (jenis, kode),
          CONSTRAINT incaso_bagian_jenis CHECK (jenis IN ('sales', 'toko')),
          CONSTRAINT incaso_bagian_isi CHECK (btrim(kode) <> '' AND (incaso IS NULL OR btrim(incaso) <> ''))
      );
      DO $incaso$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE ON incaso_bagian TO accapi_app;
          REVOKE DELETE, TRUNCATE ON incaso_bagian FROM accapi_app;
        END IF;
      END $incaso$;
      RESET lock_timeout;
    `,
  },
  {
    // Pembelian barang dagangan (owner Q98-Q101, Q442-Q467): pesanan, aturan beli, target, salinan PO, dan harga di salinan LPB. Kembaran db/migrations/0077_pembelian.sql.
    nama: "pembelian",
    sudahAda: "SELECT 1 WHERE to_regclass('beli_pesanan') IS NOT NULL",
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS beli_pesanan (
          id           uuid PRIMARY KEY,
          nomor        text NOT NULL,
          divisi       text NOT NULL,
          pemasok      text NOT NULL,
          sumber       text NOT NULL,
          nomor_luar   text NOT NULL DEFAULT '',
          tanggal      date NOT NULL,
          janji        date,
          status       text NOT NULL DEFAULT 'dipesan',
          catatan      text NOT NULL DEFAULT '',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          konfirmasi_nama text,
          konfirmasi_pada timestamptz,
          tutup_alasan text,
          tutup_nama   text,
          tutup_pada   timestamptz,
          CONSTRAINT uq_beli_pesanan_nomor UNIQUE (nomor),
          CONSTRAINT beli_pesanan_isi CHECK (nomor ~ '^BL-[0-9]{4}-[0-9]{4,}$' AND btrim(divisi) <> '' AND btrim(pemasok) <> '' AND sumber IN ('portal', 'aplikasi', 'email', 'excel', 'wa', 'lain')
              AND status IN ('dipesan', 'dikonfirmasi', 'selesai', 'batal') AND (janji IS NULL OR janji >= tanggal)),
          CONSTRAINT beli_pesanan_tutup CHECK ((status IN ('selesai', 'batal')) = (tutup_pada IS NOT NULL) AND (tutup_pada IS NULL OR btrim(coalesce(tutup_nama, '')) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_beli_pesanan ON beli_pesanan (tanggal);
      CREATE TABLE IF NOT EXISTS beli_baris (
          pesanan_id    uuid NOT NULL REFERENCES beli_pesanan (id),
          baris         integer NOT NULL,
          item_no       text,
          sementara_id  bigint,
          nama          text NOT NULL,
          saran         numeric(18,4),
          dipesan       numeric(18,4) NOT NULL,
          dikonfirmasi  numeric(18,4),
          dibatalkan    numeric(18,4) NOT NULL DEFAULT 0,
          ganti_item_no text,
          harga         numeric(18,4),
          alasan        text NOT NULL DEFAULT '',
          CONSTRAINT beli_baris_pkey PRIMARY KEY (pesanan_id, baris),
          CONSTRAINT beli_baris_isi CHECK ((item_no IS NOT NULL OR sementara_id IS NOT NULL) AND dipesan > 0 AND (dikonfirmasi IS NULL OR dikonfirmasi >= 0) AND dibatalkan >= 0 AND (harga IS NULL OR harga >= 0) AND (saran IS NULL OR saran >= 0))
      );
      CREATE INDEX IF NOT EXISTS idx_beli_baris_barang ON beli_baris (item_no);
      CREATE TABLE IF NOT EXISTS beli_lpb (
          lpb_id     bigint PRIMARY KEY,
          pesanan_id uuid REFERENCES beli_pesanan (id),
          aktif      boolean NOT NULL DEFAULT true,
          oleh_nama  text NOT NULL,
          pada       timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS beli_aturan (
          jenis           text NOT NULL,
          kode            text NOT NULL,
          kebutuhan_hari  integer,
          pengaman_hari   integer,
          kirim_hari      integer,
          minimum         numeric(18,4),
          kelipatan       numeric(18,4),
          minimum_nilai   numeric(18,2),
          berhenti        boolean NOT NULL DEFAULT false,
          alasan          text NOT NULL DEFAULT '',
          banding_item_no text,
          banding_persen  integer,
          diubah_nama     text NOT NULL,
          diubah_pada     timestamptz NOT NULL,
          CONSTRAINT beli_aturan_pkey PRIMARY KEY (jenis, kode),
          CONSTRAINT beli_aturan_isi CHECK (jenis IN ('divisi', 'pemasok', 'barang') AND btrim(kode) <> '' AND (kebutuhan_hari IS NULL OR kebutuhan_hari BETWEEN 1 AND 365) AND (pengaman_hari IS NULL OR pengaman_hari BETWEEN 0 AND 180)
              AND (kirim_hari IS NULL OR kirim_hari BETWEEN 0 AND 180) AND (minimum IS NULL OR minimum > 0) AND (kelipatan IS NULL OR kelipatan > 0) AND (minimum_nilai IS NULL OR minimum_nilai > 0)
              AND (NOT berhenti OR btrim(alasan) <> '') AND (banding_persen IS NULL OR banding_persen BETWEEN 1 AND 300) AND (jenis = 'barang' OR (NOT berhenti AND minimum IS NULL AND kelipatan IS NULL AND banding_item_no IS NULL)))
      );
      CREATE TABLE IF NOT EXISTS beli_target (
          divisi      text NOT NULL,
          bulan       text NOT NULL,
          nilai       numeric(18,2) NOT NULL,
          diubah_nama text NOT NULL,
          diubah_pada timestamptz NOT NULL,
          CONSTRAINT beli_target_pkey PRIMARY KEY (divisi, bulan),
          CONSTRAINT beli_target_isi CHECK (btrim(divisi) <> '' AND bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND nilai >= 0)
      );
      CREATE TABLE IF NOT EXISTS beli_po (
          id          bigint PRIMARY KEY,
          nomor       text NOT NULL,
          tanggal     date NOT NULL,
          pemasok     text NOT NULL DEFAULT '',
          status      text NOT NULL,
          keterangan  text NOT NULL DEFAULT '',
          barang      jsonb NOT NULL,
          dibaca_pada timestamptz NOT NULL,
          CONSTRAINT beli_po_isi CHECK (jsonb_typeof(barang) = 'array')
      );
      ALTER TABLE gudang_lpb ADD COLUMN IF NOT EXISTS harga numeric(18,4);
      ALTER TABLE kasus DROP CONSTRAINT IF EXISTS kasus_jenis, ADD CONSTRAINT kasus_jenis CHECK (jenis IN ('toko_rute', 'order_ditahan', 'faktur_antrean', 'order_tanpa_faktur', 'pelunasan_tidak_pasti', 'selisih_kasir', 'keluhan', 'selisih_beli'));
      ALTER TABLE kasus DROP CONSTRAINT IF EXISTS kasus_divisi, ADD CONSTRAINT kasus_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance', 'distribusi', 'sales', 'pembelian'));
      ALTER TABLE kasus_bantuan DROP CONSTRAINT IF EXISTS kasus_bantuan_divisi, ADD CONSTRAINT kasus_bantuan_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance', 'distribusi', 'sales', 'pembelian'));
      ALTER TABLE kasus_petugas DROP CONSTRAINT IF EXISTS kasus_petugas_divisi, ADD CONSTRAINT kasus_petugas_divisi CHECK (divisi IN ('jks', 'master', 'order', 'promo', 'incaso', 'finance', 'distribusi', 'sales', 'pembelian'));
      DO $beli$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE ON beli_pesanan, beli_baris, beli_lpb, beli_aturan, beli_target TO accapi_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON beli_po TO accapi_app;
          REVOKE DELETE, TRUNCATE ON beli_pesanan, beli_baris, beli_lpb, beli_aturan, beli_target FROM accapi_app;
          REVOKE TRUNCATE ON beli_po FROM accapi_app;
        END IF;
      END $beli$;
      RESET lock_timeout;
    `,
  },
  {
    // Stok janggal diperiksa SPV + hitungan sisa retur (owner 26 Des 2026). Kembaran db/migrations/0078_stok_retur_dicek.sql.
    nama: "stok dan retur dicek",
    sudahAda: `SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'retur_kunjungan' AND column_name = 'hitung'
               AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'idx_stok_toko_kunjungan_cek')`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE stok_toko_kunjungan
          ADD COLUMN IF NOT EXISTS maks_bulan numeric(14,2),
          ADD COLUMN IF NOT EXISTS cek_hasil text,
          ADD COLUMN IF NOT EXISTS cek_catatan text,
          ADD COLUMN IF NOT EXISTS cek_oleh text,
          ADD COLUMN IF NOT EXISTS cek_nama text,
          ADD COLUMN IF NOT EXISTS cek_pada timestamptz;
      ALTER TABLE stok_toko_kunjungan DROP CONSTRAINT IF EXISTS stok_toko_kunjungan_cek, ADD CONSTRAINT stok_toko_kunjungan_cek
          CHECK ((cek_hasil IS NULL AND cek_oleh IS NULL AND cek_pada IS NULL) OR (cek_hasil IN ('memang_ada', 'salah_isi') AND maks_bulan IS NOT NULL AND cek_oleh IS NOT NULL AND cek_pada IS NOT NULL));
      CREATE INDEX IF NOT EXISTS idx_stok_toko_kunjungan_cek ON stok_toko_kunjungan (sales_code, tanggal) WHERE maks_bulan IS NOT NULL AND cek_pada IS NULL;
      ALTER TABLE retur_kunjungan ADD COLUMN IF NOT EXISTS hitung jsonb;
      RESET lock_timeout;
    `,
  },
  {
    // Riwayat sebelum Accurate untuk hitungan sisa retur (owner 26 Des 2026). Kembaran db/migrations/0079_riwayat_lama.sql.
    nama: "riwayat lama",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'riwayat_lama'`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS riwayat_lama (
          cust_code text NOT NULL,
          item_no   text NOT NULL,
          principle text NOT NULL,
          faktur    json NOT NULL,
          diretur   numeric(16,4) NOT NULL DEFAULT 0,
          PRIMARY KEY (cust_code, item_no),
          CONSTRAINT riwayat_lama_isi CHECK (json_typeof(faktur) = 'array' AND diretur >= 0)
      );
      DO $rl$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON riwayat_lama FROM accapi_app;
          GRANT SELECT ON riwayat_lama TO accapi_app;
        END IF;
      END $rl$;
      RESET lock_timeout;
    `,
  },
  {
    // Kas dan Bank (owner Q109-Q112, Q141-Q142, Q304-Q314, Q576). Kembaran db/migrations/0080_kas_bank.sql.
    nama: "kas dan bank",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'kas_rencana'`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS kas_saldo (
          tanggal     date NOT NULL,
          akun        text NOT NULL,
          nama        text NOT NULL,
          saldo       numeric(18,2) NOT NULL,
          dibaca_pada timestamptz NOT NULL,
          CONSTRAINT kas_saldo_pkey PRIMARY KEY (tanggal, akun)
      );
      CREATE TABLE IF NOT EXISTS kas_utang (
          id          bigint PRIMARY KEY,
          nomor       text NOT NULL,
          tanggal     date NOT NULL,
          jatuh_tempo date NOT NULL,
          pemasok     text NOT NULL,
          nilai       numeric(18,2) NOT NULL,
          sisa        numeric(18,2) NOT NULL,
          dibaca_pada timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_kas_utang_sisa ON kas_utang (jatuh_tempo) WHERE sisa > 0;
      CREATE TABLE IF NOT EXISTS kas_bayar (
          id          bigint PRIMARY KEY,
          nomor       text NOT NULL,
          tanggal     date NOT NULL,
          akun        text NOT NULL,
          pemasok     text NOT NULL,
          nilai       numeric(18,2) NOT NULL,
          dibaca_pada timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_kas_bayar_tanggal ON kas_bayar (tanggal);
      CREATE TABLE IF NOT EXISTS kas_ajuan (
          id          text PRIMARY KEY,
          nomor       text NOT NULL,
          jenis       text NOT NULL,
          principal   text NOT NULL,
          tanggal     date NOT NULL,
          nilai       numeric(18,2) NOT NULL,
          ditransfer  boolean NOT NULL,
          sppd        text NOT NULL DEFAULT '',
          bayar_nomor text NOT NULL DEFAULT '',
          dibukukan   boolean NOT NULL DEFAULT false,
          muka        boolean NOT NULL DEFAULT false,
          dibaca_pada timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS kas_kebiasaan (
          customer_no text PRIMARY KEY,
          faktur      integer NOT NULL,
          umur_awal   integer NOT NULL,
          umur        integer NOT NULL,
          umur_akhir  integer NOT NULL,
          lewat       integer NOT NULL,
          dihitung_pada timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS kas_ramal (
          dasar date NOT NULL,
          siapa text NOT NULL,
          hari  date NOT NULL,
          lama  numeric(18,2) NOT NULL,
          tepat numeric(18,2) NOT NULL,
          baru  numeric(18,2) NOT NULL,
          CONSTRAINT kas_ramal_pkey PRIMARY KEY (dasar, siapa, hari),
          CONSTRAINT kas_ramal_isi CHECK (hari > dasar AND lama >= 0 AND tepat >= 0 AND baru >= 0)
      );
      CREATE TABLE IF NOT EXISTS kas_modal (
          bulan      text NOT NULL,
          divisi     text NOT NULL,
          piutang    numeric(18,2) NOT NULL,
          penjualan  numeric(18,2) NOT NULL,
          persediaan numeric(18,2) NOT NULL,
          pokok      numeric(18,2) NOT NULL,
          utang      numeric(18,2) NOT NULL,
          pembelian  numeric(18,2) NOT NULL,
          dihitung_pada timestamptz NOT NULL,
          CONSTRAINT kas_modal_pkey PRIMARY KEY (bulan, divisi),
          CONSTRAINT kas_modal_isi CHECK (bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
      );
      CREATE TABLE IF NOT EXISTS mutasi_berkas (
          id          bigserial PRIMARY KEY,
          akun        text NOT NULL,
          nama        text NOT NULL,
          sidik       text NOT NULL,
          dari        date NOT NULL,
          sampai      date NOT NULL,
          saldo_awal  numeric(18,2),
          saldo_akhir numeric(18,2),
          baris       integer NOT NULL,
          baru        integer NOT NULL,
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          batal_nama  text,
          batal_pada  timestamptz,
          batal_alasan text NOT NULL DEFAULT '',
          CONSTRAINT mutasi_berkas_isi CHECK (dari <= sampai AND baris > 0 AND baru >= 0 AND (batal_pada IS NULL) = (batal_nama IS NULL) AND (batal_pada IS NULL OR btrim(batal_alasan) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_mutasi_berkas ON mutasi_berkas (akun, sidik) WHERE batal_pada IS NULL;
      CREATE TABLE IF NOT EXISTS mutasi_bank (
          id        bigserial PRIMARY KEY,
          berkas_id bigint NOT NULL REFERENCES mutasi_berkas (id),
          akun      text NOT NULL,
          tanggal   date NOT NULL,
          ket       text NOT NULL,
          nilai     numeric(18,2) NOT NULL,
          saldo     numeric(18,2),
          urut      integer NOT NULL,
          sidik     text NOT NULL,
          aktif     boolean NOT NULL DEFAULT true,
          CONSTRAINT mutasi_bank_isi CHECK (nilai <> 0)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_mutasi_bank_sidik ON mutasi_bank (akun, sidik) WHERE aktif;
      CREATE INDEX IF NOT EXISTS idx_mutasi_bank_tanggal ON mutasi_bank (tanggal) WHERE aktif;
      CREATE INDEX IF NOT EXISTS idx_mutasi_bank_berkas ON mutasi_bank (berkas_id);
      CREATE TABLE IF NOT EXISTS mutasi_pasangan (
          id         bigserial PRIMARY KEY,
          mutasi_id  bigint NOT NULL REFERENCES mutasi_bank (id),
          jenis      text NOT NULL,
          rujukan    text NOT NULL DEFAULT '',
          nilai      numeric(18,2) NOT NULL,
          cara       text NOT NULL,
          bukti      text NOT NULL,
          oleh_nama  text NOT NULL,
          pada       timestamptz NOT NULL,
          batal_nama text,
          batal_pada timestamptz,
          CONSTRAINT mutasi_pasangan_isi CHECK (jenis IN ('pelunasan', 'pembayaran', 'setoran', 'antarbank', 'bank', 'lain') AND cara IN ('otomatis', 'petugas') AND nilai > 0 AND btrim(bukti) <> ''
              AND (jenis IN ('bank', 'lain') OR btrim(rujukan) <> '') AND (batal_pada IS NULL) = (batal_nama IS NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_mutasi_pasangan ON mutasi_pasangan (mutasi_id, jenis, rujukan) WHERE batal_pada IS NULL;
      CREATE INDEX IF NOT EXISTS idx_mutasi_pasangan_rujukan ON mutasi_pasangan (jenis, rujukan) WHERE batal_pada IS NULL;
      CREATE TABLE IF NOT EXISTS kas_konfirmasi (
          id          uuid PRIMARY KEY,
          akun        text NOT NULL,
          tanggal     date NOT NULL,
          saldo       numeric(18,2) NOT NULL,
          dana_khusus numeric(18,2) NOT NULL DEFAULT 0,
          sumber      text NOT NULL,
          berkas_id   bigint REFERENCES mutasi_berkas (id),
          catatan     text NOT NULL DEFAULT '',
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          batal_nama  text,
          batal_pada  timestamptz,
          CONSTRAINT kas_konfirmasi_isi CHECK (sumber IN ('rekening_koran', 'lihat_bank', 'hitung_fisik') AND dana_khusus >= 0 AND (sumber = 'rekening_koran') = (berkas_id IS NOT NULL) AND (batal_pada IS NULL) = (batal_nama IS NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_kas_konfirmasi ON kas_konfirmasi (akun, tanggal) WHERE batal_pada IS NULL;
      CREATE TABLE IF NOT EXISTS kas_rencana (
          id          uuid PRIMARY KEY,
          masuk       boolean NOT NULL,
          jenis       text NOT NULL,
          keterangan  text NOT NULL,
          akun        text NOT NULL,
          nominal     numeric(18,2) NOT NULL,
          mulai       date NOT NULL,
          ulang       text NOT NULL,
          sampai      date,
          aktif       boolean NOT NULL DEFAULT true,
          dibuat_nama text NOT NULL,
          dibuat_pada timestamptz NOT NULL,
          diubah_nama text NOT NULL,
          diubah_pada timestamptz NOT NULL,
          CONSTRAINT kas_rencana_isi CHECK (jenis IN ('gaji', 'operasional', 'distribusi', 'sewa', 'pajak', 'cicilan', 'lain') AND btrim(keterangan) <> '' AND btrim(akun) <> '' AND nominal > 0 AND ulang IN ('sekali', 'mingguan', 'bulanan') AND (sampai IS NULL OR sampai >= mulai))
      );
      DO $kas$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON kas_saldo, kas_utang, kas_bayar, kas_ajuan, kas_kebiasaan, kas_ramal, kas_modal TO accapi_app;
          GRANT SELECT, INSERT, UPDATE ON kas_konfirmasi, kas_rencana, mutasi_berkas, mutasi_bank, mutasi_pasangan TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE mutasi_berkas_id_seq, mutasi_bank_id_seq, mutasi_pasangan_id_seq TO accapi_app;
          REVOKE DELETE, TRUNCATE ON kas_konfirmasi, kas_rencana, mutasi_berkas, mutasi_bank, mutasi_pasangan FROM accapi_app;
          REVOKE TRUNCATE ON kas_saldo, kas_utang, kas_bayar, kas_ajuan, kas_kebiasaan, kas_ramal, kas_modal FROM accapi_app;
        END IF;
      END $kas$;
      RESET lock_timeout;
    `,
  },
  {
    // Kembaran db/migrations/0081_dana_principal.sql (owner Q241-Q258). EXPAND saja.
    nama: "dana marketing dan profil principal",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'principal_kesepakatan'`,
    sql: `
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
    `,
  },
  {
    // Kembaran db/migrations/0082_manajemen.sql (owner Q267-Q337). EXPAND saja.
    nama: "manajemen dan laba",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'keputusan'`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS laba_akun (
          no          text PRIMARY KEY,
          nama        text NOT NULL,
          jenis       text NOT NULL,
          dibaca_pada timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS laba_faktur (
          nomor       text PRIMARY KEY,
          jenis       text NOT NULL,
          tanggal     date NOT NULL,
          divisi      text NOT NULL,
          salesman_id bigint NOT NULL DEFAULT 0,
          customer_no text NOT NULL,
          jurnal      numeric(18,2) NOT NULL,
          total       numeric(18,2) NOT NULL,
          bruto       numeric(18,2) NOT NULL,
          dpp         numeric(18,2) NOT NULL,
          pokok       numeric(18,2) NOT NULL,
          dibaca_pada timestamptz NOT NULL,
          CONSTRAINT laba_faktur_jenis CHECK (jenis IN ('jual', 'retur'))
      );
      CREATE INDEX IF NOT EXISTS idx_laba_faktur_tanggal ON laba_faktur (tanggal);
      CREATE TABLE IF NOT EXISTS laba_jurnal (
          id          bigint PRIMARY KEY,
          tanggal     date NOT NULL,
          total       numeric(18,2) NOT NULL,
          dibaca_pada timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_laba_jurnal_tanggal ON laba_jurnal (tanggal);
      CREATE TABLE IF NOT EXISTS laba_baris (
          jurnal_id   bigint NOT NULL REFERENCES laba_jurnal (id) ON DELETE CASCADE,
          urut        integer NOT NULL,
          tanggal     date NOT NULL,
          nomor       text NOT NULL,
          divisi      text NOT NULL,
          akun        text NOT NULL,
          nilai       numeric(18,2) NOT NULL,
          ket         text NOT NULL DEFAULT '',
          CONSTRAINT laba_baris_pkey PRIMARY KEY (jurnal_id, urut)
      );
      CREATE INDEX IF NOT EXISTS idx_laba_baris_tanggal ON laba_baris (tanggal, akun);
      CREATE TABLE IF NOT EXISTS laba_hari (
          tanggal     date PRIMARY KEY,
          faktur      integer NOT NULL,
          retur       integer NOT NULL,
          lain        integer NOT NULL,
          belum       integer NOT NULL,
          kurang      integer NOT NULL DEFAULT 0,
          dibaca_pada timestamptz NOT NULL,
          barang_pada timestamptz
      );
      CREATE TABLE IF NOT EXISTS laba_barang (
          tanggal     date NOT NULL,
          divisi      text NOT NULL,
          item_no     text NOT NULL,
          qty         numeric(18,4) NOT NULL,
          bruto       numeric(18,4) NOT NULL,
          dpp         numeric(18,4) NOT NULL,
          pokok       numeric(18,4) NOT NULL,
          retur       numeric(18,4) NOT NULL,
          retur_pokok numeric(18,4) NOT NULL,
          CONSTRAINT laba_barang_pkey PRIMARY KEY (tanggal, divisi, item_no)
      );
      CREATE TABLE IF NOT EXISTS laba_cocok (
          tanggal     date NOT NULL,
          akun        text NOT NULL,
          accurate    numeric(18,2) NOT NULL,
          kita        numeric(18,2) NOT NULL,
          CONSTRAINT laba_cocok_pkey PRIMARY KEY (tanggal, akun)
      );
      CREATE TABLE IF NOT EXISTS laba_angka (
          periode       text NOT NULL,
          tingkat       text NOT NULL,
          kunci         text NOT NULL,
          nama          text NOT NULL,
          bruto         numeric(18,2) NOT NULL,
          dpp           numeric(18,2) NOT NULL,
          pokok         numeric(18,2) NOT NULL,
          retur         numeric(18,2) NOT NULL,
          retur_pokok   numeric(18,2) NOT NULL,
          qty           numeric(18,4) NOT NULL,
          faktur        integer NOT NULL,
          dari          date NOT NULL,
          sampai        date NOT NULL,
          dihitung_pada timestamptz NOT NULL,
          CONSTRAINT laba_angka_pkey PRIMARY KEY (periode, tingkat, kunci)
      );
      CREATE TABLE IF NOT EXISTS jual_lama (
          tanggal     date NOT NULL,
          divisi      text NOT NULL,
          nilai       numeric(18,2) NOT NULL,
          CONSTRAINT jual_lama_pkey PRIMARY KEY (tanggal, divisi)
      );
      CREATE TABLE IF NOT EXISTS ramal_jual (
          bulan         text NOT NULL,
          divisi        text NOT NULL,
          dasar         date NOT NULL,
          nilai         numeric(18,2) NOT NULL,
          rendah        numeric(18,2) NOT NULL,
          tinggi        numeric(18,2) NOT NULL,
          sederhana     numeric(18,2) NOT NULL,
          target        numeric(18,2),
          berjalan      numeric(18,2) NOT NULL,
          hari          integer NOT NULL,
          sisa          integer NOT NULL,
          dihitung_pada timestamptz NOT NULL,
          CONSTRAINT ramal_jual_pkey PRIMARY KEY (bulan, divisi, dasar)
      );
      CREATE TABLE IF NOT EXISTS ramal_koreksi (
          id          uuid PRIMARY KEY,
          bulan       text NOT NULL,
          divisi      text NOT NULL,
          semula      numeric(18,2) NOT NULL,
          nilai       numeric(18,2) NOT NULL,
          alasan      text NOT NULL,
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          CONSTRAINT ramal_koreksi_isi CHECK (nilai >= 0 AND btrim(alasan) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_ramal_koreksi ON ramal_koreksi (bulan, divisi, pada);
      CREATE TABLE IF NOT EXISTS anggaran (
          id           uuid PRIMARY KEY,
          tahun        integer NOT NULL,
          divisi       text NOT NULL DEFAULT '',
          akun         text NOT NULL,
          nama         text NOT NULL,
          jenis        text NOT NULL,
          awal         jsonb NOT NULL,
          dasar        text NOT NULL,
          investasi    jsonb,
          status       text NOT NULL DEFAULT 'usulan',
          usul_id      text NOT NULL,
          usul_nama    text NOT NULL,
          usul_pada    timestamptz NOT NULL,
          putus_nama   text,
          putus_pada   timestamptz,
          putus_alasan text NOT NULL DEFAULT '',
          CONSTRAINT anggaran_isi CHECK (jenis IN ('biaya', 'investasi') AND status IN ('usulan', 'berlaku', 'ditolak') AND jsonb_typeof(awal) = 'array' AND jsonb_array_length(awal) = 12 AND btrim(akun) <> '' AND btrim(nama) <> '' AND btrim(dasar) <> '' AND tahun BETWEEN 2026 AND 2100),
          CONSTRAINT anggaran_putus CHECK (status = 'usulan' OR (putus_nama IS NOT NULL AND putus_pada IS NOT NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_anggaran_pos ON anggaran (tahun, divisi, akun, nama) WHERE status <> 'ditolak';
      CREATE TABLE IF NOT EXISTS anggaran_ajuan (
          id           uuid PRIMARY KEY,
          anggaran_id  uuid NOT NULL REFERENCES anggaran (id),
          jenis        text NOT NULL,
          bulan        integer NOT NULL,
          nilai        numeric(18,2) NOT NULL,
          ke_id        uuid REFERENCES anggaran (id),
          ke_bulan     integer,
          keperluan    text NOT NULL,
          dampak       text NOT NULL DEFAULT '',
          lebih        numeric(18,2) NOT NULL DEFAULT 0,
          status       text NOT NULL DEFAULT 'diajukan',
          jurnal       text NOT NULL DEFAULT '',
          usul_id      text NOT NULL,
          usul_nama    text NOT NULL,
          usul_pada    timestamptz NOT NULL,
          putus_nama   text,
          putus_pada   timestamptz,
          putus_alasan text NOT NULL DEFAULT '',
          CONSTRAINT anggaran_ajuan_isi CHECK (jenis IN ('pakai', 'revisi', 'pindah') AND bulan BETWEEN 1 AND 12 AND nilai <> 0 AND (nilai > 0 OR jenis = 'revisi') AND btrim(keperluan) <> '' AND status IN ('diajukan', 'disetujui', 'ditolak', 'selesai', 'batal')),
          CONSTRAINT anggaran_ajuan_pindah CHECK ((jenis = 'pindah') = (ke_id IS NOT NULL AND ke_bulan BETWEEN 1 AND 12)),
          CONSTRAINT anggaran_ajuan_lebih CHECK (lebih = 0 OR (jenis = 'pakai' AND btrim(dampak) <> '')),
          CONSTRAINT anggaran_ajuan_putus CHECK (status = 'diajukan' OR (putus_nama IS NOT NULL AND putus_pada IS NOT NULL)),
          CONSTRAINT anggaran_ajuan_selesai CHECK ((status = 'selesai') = (jurnal <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_anggaran_ajuan ON anggaran_ajuan (anggaran_id, status);
      CREATE TABLE IF NOT EXISTS keputusan (
          id           uuid PRIMARY KEY,
          masalah      text NOT NULL,
          divisi       text NOT NULL DEFAULT '',
          ukuran       text NOT NULL,
          saat         jsonb NOT NULL,
          saran        text NOT NULL DEFAULT '',
          putusan      text NOT NULL,
          alasan       text NOT NULL,
          pic          text NOT NULL,
          target       numeric(18,4),
          evaluasi     date NOT NULL,
          status       text NOT NULL DEFAULT 'berjalan',
          hasil        jsonb,
          catatan      text NOT NULL DEFAULT '',
          dibuat_id    text NOT NULL,
          dibuat_nama  text NOT NULL,
          dibuat_pada  timestamptz NOT NULL,
          tutup_nama   text,
          tutup_pada   timestamptz,
          CONSTRAINT keputusan_isi CHECK (btrim(masalah) <> '' AND btrim(putusan) <> '' AND btrim(alasan) <> '' AND btrim(pic) <> '' AND status IN ('berjalan', 'berhasil', 'sebagian', 'gagal', 'batal')),
          CONSTRAINT keputusan_tutup CHECK (status = 'berjalan' OR (tutup_nama IS NOT NULL AND tutup_pada IS NOT NULL AND btrim(catatan) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_keputusan_status ON keputusan (status, evaluasi);
      DO $laba$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON laba_akun, laba_faktur, laba_jurnal, laba_baris, laba_hari, laba_barang, laba_cocok, laba_angka, ramal_jual TO accapi_app;
          GRANT SELECT ON jual_lama TO accapi_app;
          GRANT SELECT, INSERT ON ramal_koreksi TO accapi_app;
          GRANT SELECT, INSERT, UPDATE ON anggaran, anggaran_ajuan, keputusan TO accapi_app;
          REVOKE DELETE, TRUNCATE ON ramal_koreksi, anggaran, anggaran_ajuan, keputusan FROM accapi_app;
          REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON jual_lama FROM accapi_app;
          REVOKE TRUNCATE ON laba_akun, laba_faktur, laba_jurnal, laba_baris, laba_hari, laba_barang, laba_cocok, laba_angka, ramal_jual FROM accapi_app;
        END IF;
      END $laba$;
      RESET lock_timeout;
    `,
  },
  {
    // Kembaran db/migrations/0083_tutup_buku.sql (owner Q552-Q633). EXPAND saja.
    nama: "tutup buku dan pemeriksaan",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'laporan_periksa'`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS akun_saldo (
          tanggal     date NOT NULL,
          akun        text NOT NULL,
          nama        text NOT NULL,
          jenis       text NOT NULL,
          saldo       numeric(18,2) NOT NULL,
          dibaca_pada timestamptz NOT NULL,
          PRIMARY KEY (tanggal, akun)
      );
      CREATE TABLE IF NOT EXISTS jurnal_daftar (
          id          bigint PRIMARY KEY,
          tanggal     date NOT NULL,
          nomor       text NOT NULL,
          jenis       text NOT NULL,
          divisi      text NOT NULL DEFAULT '',
          total       numeric(18,2) NOT NULL,
          ket         text NOT NULL DEFAULT '',
          dibuat_pada timestamptz,
          diubah_pada timestamptz,
          isi_total   numeric(18,2),
          dibaca_pada timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jurnal_daftar_tanggal ON jurnal_daftar (tanggal, jenis);
      CREATE INDEX IF NOT EXISTS idx_jurnal_daftar_nomor ON jurnal_daftar (nomor);
      CREATE TABLE IF NOT EXISTS jurnal_isi (
          jurnal_id bigint NOT NULL REFERENCES jurnal_daftar (id) ON DELETE CASCADE,
          urut      integer NOT NULL,
          akun      text NOT NULL,
          nilai     numeric(18,2) NOT NULL,
          PRIMARY KEY (jurnal_id, urut)
      );
      CREATE INDEX IF NOT EXISTS idx_jurnal_isi_akun ON jurnal_isi (akun);
      CREATE TABLE IF NOT EXISTS jurnal_hari (
          tanggal     date PRIMARY KEY,
          jumlah      integer NOT NULL,
          dibaca_pada timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cocok_buku (
          tanggal       date NOT NULL,
          jenis         text NOT NULL,
          kunci         text NOT NULL DEFAULT '',
          nama          text NOT NULL,
          buku          numeric(18,2) NOT NULL,
          rinci         numeric(18,2) NOT NULL,
          dihitung_pada timestamptz NOT NULL,
          PRIMARY KEY (tanggal, jenis, kunci)
      );
      CREATE TABLE IF NOT EXISTS uji_hasil (
          uji      text NOT NULL,
          kunci    text NOT NULL,
          judul    text NOT NULL,
          rincian  text NOT NULL,
          bagian   text NOT NULL,
          nilai    numeric(18,2),
          tanggal  date NOT NULL,
          tautan   text,
          sidik    text NOT NULL,
          pertama  timestamptz NOT NULL,
          terakhir timestamptz NOT NULL,
          PRIMARY KEY (uji, kunci)
      );
      CREATE TABLE IF NOT EXISTS jurnal_ubah (
          id           bigserial PRIMARY KEY,
          jurnal_id    bigint NOT NULL,
          nomor        text NOT NULL,
          jenis        text NOT NULL,
          divisi       text NOT NULL DEFAULT '',
          tanggal      date NOT NULL,
          tanggal_baru date,
          semula       numeric(18,2),
          menjadi      numeric(18,2),
          diubah_pada  timestamptz,
          dilihat_pada timestamptz NOT NULL,
          CONSTRAINT jurnal_ubah_jenis CHECK (jenis IN ('masuk', 'ubah', 'pindah', 'hapus'))
      );
      CREATE INDEX IF NOT EXISTS idx_jurnal_ubah_tanggal ON jurnal_ubah (tanggal, id);
      CREATE TABLE IF NOT EXISTS cocok_catatan (
          id        uuid PRIMARY KEY,
          jenis     text NOT NULL,
          kunci     text NOT NULL DEFAULT '',
          selisih   numeric(18,2) NOT NULL,
          sebab     text NOT NULL,
          pic       text NOT NULL,
          target    date NOT NULL,
          bukti     text NOT NULL DEFAULT '',
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT cocok_catatan_isi CHECK (btrim(sebab) <> '' AND btrim(pic) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_cocok_catatan ON cocok_catatan (jenis, kunci, pada);
      CREATE TABLE IF NOT EXISTS tutup_isi (
          id         uuid PRIMARY KEY,
          bulan      text NOT NULL,
          syarat     text NOT NULL,
          hasil      text NOT NULL,
          sidik      text NOT NULL DEFAULT '',
          nilai      numeric(18,2),
          penjelasan text NOT NULL,
          risiko     text NOT NULL DEFAULT '',
          bukti      text NOT NULL DEFAULT '',
          pic        text NOT NULL DEFAULT '',
          target     date,
          oleh_id    text NOT NULL,
          oleh_nama  text NOT NULL,
          pada       timestamptz NOT NULL,
          CONSTRAINT tutup_isi_hasil CHECK (hasil IN ('selesai', 'dikecualikan', 'dicabut') AND btrim(penjelasan) <> '' AND bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
          CONSTRAINT tutup_isi_kecuali CHECK (hasil <> 'dikecualikan' OR (btrim(risiko) <> '' AND btrim(pic) <> '' AND target IS NOT NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_tutup_isi ON tutup_isi (bulan, syarat, pada);
      CREATE TABLE IF NOT EXISTS tutup_buku_event (
          id        uuid PRIMARY KEY,
          masa      text NOT NULL,
          jenis     text NOT NULL,
          alasan    text NOT NULL DEFAULT '',
          isi       jsonb,
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT tutup_buku_event_jenis CHECK (jenis IN ('ajukan', 'sahkan', 'tolak', 'buka') AND (jenis NOT IN ('tolak', 'buka') OR btrim(alasan) <> '')),
          CONSTRAINT tutup_buku_event_masa CHECK (masa ~ '^[0-9]{4}(-(0[1-9]|1[0-2])|-K[1-4])?$')
      );
      CREATE INDEX IF NOT EXISTS idx_tutup_buku_event ON tutup_buku_event (masa, pada);
      CREATE TABLE IF NOT EXISTS jurnal_periksa (
          id        uuid PRIMARY KEY,
          jurnal_id bigint NOT NULL,
          nomor     text NOT NULL,
          sidik     text NOT NULL,
          hasil     text NOT NULL,
          catatan   text NOT NULL DEFAULT '',
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT jurnal_periksa_hasil CHECK (hasil IN ('sesuai', 'salah') AND (hasil = 'sesuai' OR btrim(catatan) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_jurnal_periksa ON jurnal_periksa (jurnal_id, pada);
      CREATE TABLE IF NOT EXISTS jurnal_rancang (
          id            uuid PRIMARY KEY,
          asal          text NOT NULL DEFAULT '',
          tanggal       date NOT NULL,
          divisi        text NOT NULL,
          keterangan    text NOT NULL,
          alasan        text NOT NULL,
          bukti         text NOT NULL DEFAULT '',
          baris         jsonb NOT NULL,
          nilai         numeric(18,2) NOT NULL,
          status        text NOT NULL DEFAULT 'usulan',
          usul_id       text NOT NULL,
          usul_nama     text NOT NULL,
          usul_pada     timestamptz NOT NULL,
          putus_nama    text,
          putus_pada    timestamptz,
          putus_alasan  text NOT NULL DEFAULT '',
          nomor_jurnal  text NOT NULL DEFAULT '',
          buku_nama     text,
          buku_pada     timestamptz,
          CONSTRAINT jurnal_rancang_isi CHECK (btrim(keterangan) <> '' AND btrim(alasan) <> '' AND nilai > 0 AND status IN ('usulan', 'disetujui', 'ditolak', 'dibukukan', 'batal')),
          CONSTRAINT jurnal_rancang_putus CHECK (status IN ('usulan', 'batal') OR (putus_nama IS NOT NULL AND putus_pada IS NOT NULL)),
          CONSTRAINT jurnal_rancang_buku CHECK (status <> 'dibukukan' OR (btrim(nomor_jurnal) <> '' AND buku_pada IS NOT NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_jurnal_rancang_status ON jurnal_rancang (status, tanggal);
      CREATE TABLE IF NOT EXISTS akun_aturan (
          id           uuid PRIMARY KEY,
          kata         text NOT NULL,
          divisi       text NOT NULL DEFAULT '',
          akun         text NOT NULL,
          alasan       text NOT NULL,
          mulai        date NOT NULL,
          sampai       date,
          status       text NOT NULL DEFAULT 'usulan',
          usul_id      text NOT NULL,
          usul_nama    text NOT NULL,
          usul_pada    timestamptz NOT NULL,
          putus_nama   text,
          putus_pada   timestamptz,
          putus_alasan text NOT NULL DEFAULT '',
          CONSTRAINT akun_aturan_isi CHECK (btrim(kata) <> '' AND btrim(akun) <> '' AND btrim(alasan) <> '' AND status IN ('usulan', 'berlaku', 'ditolak') AND (sampai IS NULL OR sampai >= mulai)),
          CONSTRAINT akun_aturan_putus CHECK (status = 'usulan' OR (putus_nama IS NOT NULL AND putus_pada IS NOT NULL))
      );
      CREATE TABLE IF NOT EXISTS temuan (
          id              uuid PRIMARY KEY,
          nomor           text NOT NULL UNIQUE,
          judul           text NOT NULL,
          uraian          text NOT NULL,
          bagian          text NOT NULL,
          terkait         jsonb NOT NULL DEFAULT '[]'::jsonb,
          sumber          text NOT NULL DEFAULT '',
          rahasia         boolean NOT NULL DEFAULT false,
          status          text NOT NULL DEFAULT 'indikasi',
          pic_id          text,
          pic_nama        text NOT NULL DEFAULT '',
          pemeriksa_id    text NOT NULL,
          pemeriksa_nama  text NOT NULL,
          target          date,
          nilai_transaksi numeric(18,2),
          nilai_selisih   numeric(18,2),
          kemungkinan     numeric(18,2),
          terbukti        numeric(18,2),
          kembali         numeric(18,2),
          hasil           text,
          sebelum_id      uuid REFERENCES temuan (id),
          dibuat_pada     timestamptz NOT NULL,
          diubah_pada     timestamptz NOT NULL,
          ditutup_pada    timestamptz,
          CONSTRAINT temuan_isi CHECK (btrim(judul) <> '' AND btrim(uraian) <> '' AND btrim(bagian) <> '' AND status IN ('indikasi', 'terbukti', 'dijelaskan', 'perbaikan', 'diuji', 'selesai', 'bukan')),
          CONSTRAINT temuan_tutup CHECK (status NOT IN ('selesai', 'bukan') OR (hasil IS NOT NULL AND ditutup_pada IS NOT NULL)),
          CONSTRAINT temuan_pic CHECK (status IN ('indikasi', 'bukan') OR pic_id IS NOT NULL)
      );
      CREATE INDEX IF NOT EXISTS idx_temuan_status ON temuan (status, target);
      CREATE TABLE IF NOT EXISTS temuan_event (
          id        uuid PRIMARY KEY,
          temuan_id uuid NOT NULL REFERENCES temuan (id),
          jenis     text NOT NULL,
          catatan   text NOT NULL,
          isi       jsonb,
          foto      text,
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT temuan_event_isi CHECK (btrim(jenis) <> '' AND btrim(catatan) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_temuan_event ON temuan_event (temuan_id, pada);
      CREATE TABLE IF NOT EXISTS uji_putusan (
          id        uuid PRIMARY KEY,
          uji       text NOT NULL,
          kunci     text NOT NULL,
          sidik     text NOT NULL,
          hasil     text NOT NULL,
          alasan    text NOT NULL,
          temuan_id uuid REFERENCES temuan (id),
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT uji_putusan_isi CHECK (btrim(alasan) <> '' AND hasil IN ('sah', 'input', 'sistem', 'pengecualian', 'dokumen', 'temuan') AND (hasil <> 'temuan' OR temuan_id IS NOT NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_uji_putusan ON uji_putusan (uji, kunci, pada);
      CREATE TABLE IF NOT EXISTS periksa (
          id           uuid PRIMARY KEY,
          jenis        text NOT NULL,
          judul        text NOT NULL,
          lingkup      text NOT NULL,
          bagian       text NOT NULL,
          jadwal       date NOT NULL,
          status       text NOT NULL DEFAULT 'rencana',
          ringkasan    text NOT NULL DEFAULT '',
          dibuat_id    text NOT NULL,
          dibuat_nama  text NOT NULL,
          dibuat_pada  timestamptz NOT NULL,
          selesai_nama text,
          selesai_pada timestamptz,
          CONSTRAINT periksa_isi CHECK (jenis IN ('sampel', 'mendadak', 'rutin') AND btrim(judul) <> '' AND btrim(lingkup) <> '' AND btrim(bagian) <> '' AND status IN ('rencana', 'berjalan', 'selesai', 'batal')),
          CONSTRAINT periksa_tutup CHECK (status NOT IN ('selesai', 'batal') OR (btrim(ringkasan) <> '' AND selesai_nama IS NOT NULL AND selesai_pada IS NOT NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_periksa_status ON periksa (status, jadwal);
      CREATE TABLE IF NOT EXISTS periksa_butir (
          id         uuid PRIMARY KEY,
          periksa_id uuid NOT NULL REFERENCES periksa (id),
          urut       integer NOT NULL,
          rujukan    text NOT NULL,
          keterangan text NOT NULL DEFAULT '',
          nilai      numeric(18,2),
          alasan     text NOT NULL,
          hasil      text NOT NULL DEFAULT 'belum',
          catatan    text NOT NULL DEFAULT '',
          foto       text,
          oleh_id    text,
          oleh_nama  text,
          pada       timestamptz,
          CONSTRAINT periksa_butir_isi CHECK (btrim(rujukan) <> '' AND btrim(alasan) <> '' AND hasil IN ('belum', 'sesuai', 'tidak') AND (hasil = 'belum' OR oleh_nama IS NOT NULL) AND (hasil <> 'tidak' OR btrim(catatan) <> '')),
          UNIQUE (periksa_id, urut)
      );
      CREATE INDEX IF NOT EXISTS idx_periksa_butir_rujukan ON periksa_butir (rujukan);
      CREATE TABLE IF NOT EXISTS risiko (
          id           uuid PRIMARY KEY,
          kategori     text NOT NULL,
          uraian       text NOT NULL,
          akibat       text NOT NULL,
          pic          text NOT NULL,
          peluang      smallint NOT NULL,
          dampak       smallint NOT NULL,
          tindakan     text NOT NULL,
          sisa_peluang smallint NOT NULL,
          sisa_dampak  smallint NOT NULL,
          ukuran       text NOT NULL DEFAULT '',
          batas        numeric(18,4),
          tinjau       date NOT NULL,
          status       text NOT NULL DEFAULT 'aktif',
          catatan      text NOT NULL DEFAULT '',
          dibuat_nama  text NOT NULL,
          dibuat_pada  timestamptz NOT NULL,
          diubah_nama  text NOT NULL,
          diubah_pada  timestamptz NOT NULL,
          CONSTRAINT risiko_isi CHECK (btrim(uraian) <> '' AND btrim(akibat) <> '' AND btrim(pic) <> '' AND btrim(tindakan) <> '' AND peluang BETWEEN 1 AND 5 AND dampak BETWEEN 1 AND 5 AND sisa_peluang BETWEEN 1 AND 5 AND sisa_dampak BETWEEN 1 AND 5 AND status IN ('aktif', 'selesai') AND (status = 'aktif' OR btrim(catatan) <> ''))
      );
      CREATE TABLE IF NOT EXISTS kewajiban (
          id           uuid PRIMARY KEY,
          kategori     text NOT NULL,
          nama         text NOT NULL,
          jatuh_tempo  date NOT NULL,
          ulang        text NOT NULL DEFAULT 'tidak',
          ingat_hari   integer NOT NULL DEFAULT 14,
          pic          text NOT NULL,
          rujukan      text NOT NULL DEFAULT '',
          tahan        boolean NOT NULL DEFAULT false,
          status       text NOT NULL DEFAULT 'aktif',
          catatan      text NOT NULL DEFAULT '',
          dibuat_nama  text NOT NULL,
          dibuat_pada  timestamptz NOT NULL,
          diubah_nama  text NOT NULL,
          diubah_pada  timestamptz NOT NULL,
          CONSTRAINT kewajiban_isi CHECK (btrim(nama) <> '' AND btrim(pic) <> '' AND ulang IN ('tidak', 'bulan', 'triwulan', 'tahun') AND ingat_hari BETWEEN 0 AND 365 AND status IN ('aktif', 'selesai'))
      );
      CREATE TABLE IF NOT EXISTS laporan_periksa (
          id        uuid PRIMARY KEY,
          bulan     text NOT NULL,
          isi       jsonb NOT NULL,
          catatan   text NOT NULL,
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT laporan_periksa_isi CHECK (bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND btrim(catatan) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_laporan_periksa ON laporan_periksa (bulan, pada);
      DO $buku$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON akun_saldo, jurnal_daftar, jurnal_isi, jurnal_hari, cocok_buku, uji_hasil TO accapi_app;
          GRANT SELECT, INSERT ON jurnal_ubah, cocok_catatan, tutup_isi, tutup_buku_event, jurnal_periksa, temuan_event, uji_putusan, laporan_periksa TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE jurnal_ubah_id_seq TO accapi_app;
          GRANT SELECT, INSERT, UPDATE ON jurnal_rancang, akun_aturan, temuan, periksa, periksa_butir, risiko, kewajiban TO accapi_app;
          REVOKE UPDATE, DELETE, TRUNCATE ON jurnal_ubah, cocok_catatan, tutup_isi, tutup_buku_event, jurnal_periksa, temuan_event, uji_putusan, laporan_periksa FROM accapi_app;
          REVOKE DELETE, TRUNCATE ON jurnal_rancang, akun_aturan, temuan, periksa, periksa_butir, risiko, kewajiban FROM accapi_app;
          REVOKE TRUNCATE ON akun_saldo, jurnal_daftar, jurnal_isi, jurnal_hari, cocok_buku, uji_hasil FROM accapi_app;
        END IF;
      END $buku$;
      RESET lock_timeout;
    `,
  },
  {
    // 0084: Karyawan dan kehadiran (Q343-Q371, Q414, Q432-Q434, Q438). Skema `hr` sendiri supaya akun baca-saja di server tidak ikut membacanya. Kembaran db/migrations/0084_karyawan.sql.
    nama: "karyawan dan kehadiran",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = 'hr' AND table_name = 'jejak'`,
    sql: `
      SET lock_timeout = '5s';
      CREATE SCHEMA IF NOT EXISTS hr;
      CREATE TABLE IF NOT EXISTS hr.bagian (
          id        uuid PRIMARY KEY,
          nama      text NOT NULL,
          induk_id  uuid REFERENCES hr.bagian (id),
          aktif     boolean NOT NULL DEFAULT true,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT bagian_isi CHECK (btrim(nama) <> '' AND induk_id IS DISTINCT FROM id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_bagian_nama ON hr.bagian (upper(nama)) WHERE aktif;
      CREATE TABLE IF NOT EXISTS hr.jabatan (
          id            uuid PRIMARY KEY,
          nama          text NOT NULL,
          bagian_id     uuid NOT NULL REFERENCES hr.bagian (id),
          tingkat       smallint NOT NULL,
          posisi        integer NOT NULL DEFAULT 0,
          minimal_hadir integer NOT NULL DEFAULT 0,
          aktif         boolean NOT NULL DEFAULT true,
          oleh_nama     text NOT NULL,
          pada          timestamptz NOT NULL,
          CONSTRAINT jabatan_isi CHECK (btrim(nama) <> '' AND tingkat BETWEEN 1 AND 9 AND posisi BETWEEN 0 AND 1000 AND minimal_hadir BETWEEN 0 AND 1000)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_jabatan_nama ON hr.jabatan (bagian_id, upper(nama)) WHERE aktif;
      CREATE TABLE IF NOT EXISTS hr.karyawan (
          id           uuid PRIMARY KEY,
          nomor        text NOT NULL UNIQUE,
          nama         text NOT NULL,
          no_hp        text NOT NULL DEFAULT '',
          user_id      text UNIQUE,
          nomor_mesin  text UNIQUE,
          pribadi      jsonb NOT NULL DEFAULT '{}',
          digabung_ke  uuid REFERENCES hr.karyawan (id),
          dibuat_nama  text NOT NULL,
          dibuat_pada  timestamptz NOT NULL,
          diubah_pada  timestamptz NOT NULL,
          CONSTRAINT karyawan_isi CHECK (nomor ~ '^[0-9]{6}$' AND btrim(nama) <> '' AND digabung_ke IS DISTINCT FROM id)
      );
      CREATE TABLE IF NOT EXISTS hr.kode (
          kode        text PRIMARY KEY,
          karyawan_id uuid REFERENCES hr.karyawan (id),
          alasan      text NOT NULL DEFAULT '',
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          CONSTRAINT kode_isi CHECK (btrim(kode) <> '' AND (karyawan_id IS NOT NULL OR btrim(alasan) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_kode_karyawan ON hr.kode (karyawan_id);
      CREATE TABLE IF NOT EXISTS hr.masa_kerja (
          id            uuid PRIMARY KEY,
          karyawan_id   uuid NOT NULL REFERENCES hr.karyawan (id),
          ikatan        text NOT NULL,
          awal          date NOT NULL,
          mulai         date NOT NULL,
          selesai       date,
          ikatan_sampai date,
          sebab         text NOT NULL DEFAULT '',
          batal_alasan  text NOT NULL DEFAULT '',
          oleh_nama     text NOT NULL,
          pada          timestamptz NOT NULL,
          CONSTRAINT masa_kerja_isi CHECK (ikatan IN ('tetap', 'kontrak', 'percobaan', 'harian') AND awal <= mulai AND (selesai IS NULL OR selesai >= mulai) AND (ikatan_sampai IS NULL OR ikatan_sampai >= mulai))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_masa_kerja_terbuka ON hr.masa_kerja (karyawan_id) WHERE selesai IS NULL AND batal_alasan = '';
      CREATE INDEX IF NOT EXISTS idx_hr_masa_kerja ON hr.masa_kerja (karyawan_id, mulai);
      CREATE TABLE IF NOT EXISTS hr.tugas (
          id          uuid PRIMARY KEY,
          karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
          jenis       text NOT NULL,
          jabatan_id  uuid NOT NULL REFERENCES hr.jabatan (id),
          divisi      jsonb NOT NULL DEFAULT '[]',
          area        text NOT NULL DEFAULT '',
          atasan_id   uuid REFERENCES hr.karyawan (id),
          pengarah    jsonb NOT NULL DEFAULT '[]',
          mulai       date NOT NULL,
          selesai     date,
          alasan      text NOT NULL,
          batal_alasan text NOT NULL DEFAULT '',
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          CONSTRAINT tugas_isi CHECK (jenis IN ('utama', 'tambahan', 'sementara') AND atasan_id IS DISTINCT FROM karyawan_id AND (selesai IS NULL OR selesai >= mulai) AND (jenis <> 'sementara' OR selesai IS NOT NULL) AND btrim(alasan) <> '')
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_tugas_utama ON hr.tugas (karyawan_id) WHERE jenis = 'utama' AND selesai IS NULL AND batal_alasan = '';
      CREATE INDEX IF NOT EXISTS idx_hr_tugas ON hr.tugas (karyawan_id, mulai);
      CREATE INDEX IF NOT EXISTS idx_hr_tugas_atasan ON hr.tugas (atasan_id) WHERE atasan_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS hr.berkas_isi (
          id        uuid PRIMARY KEY,
          nama      text NOT NULL,
          tipe      text NOT NULL,
          ukuran    integer NOT NULL,
          isi       bytea NOT NULL,
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT berkas_isi_tipe CHECK (tipe IN ('application/pdf', 'image/jpeg', 'image/png') AND ukuran BETWEEN 1 AND 8388608 AND octet_length(isi) = ukuran)
      );
      CREATE TABLE IF NOT EXISTS hr.berkas (
          id             uuid PRIMARY KEY,
          karyawan_id    uuid NOT NULL REFERENCES hr.karyawan (id),
          jenis          text NOT NULL,
          judul          text NOT NULL,
          nomor          text NOT NULL DEFAULT '',
          berlaku_sampai date,
          isi_id         uuid REFERENCES hr.berkas_isi (id),
          status         text NOT NULL DEFAULT 'aktif',
          alasan         text NOT NULL DEFAULT '',
          oleh_nama      text NOT NULL,
          pada           timestamptz NOT NULL,
          CONSTRAINT berkas_isi_sah CHECK (jenis IN ('kontrak', 'identitas', 'sertifikat', 'sim', 'ijazah', 'kesehatan', 'lain') AND btrim(judul) <> '' AND status IN ('aktif', 'diganti', 'batal') AND (status = 'aktif' OR btrim(alasan) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_berkas ON hr.berkas (karyawan_id, status);
      CREATE TABLE IF NOT EXISTS hr.rangkaian (
          id          uuid PRIMARY KEY,
          karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
          jenis       text NOT NULL,
          tanggal     date NOT NULL,
          keterangan  text NOT NULL DEFAULT '',
          status      text NOT NULL DEFAULT 'berjalan',
          alasan      text NOT NULL DEFAULT '',
          dibuat_nama text NOT NULL,
          dibuat_pada timestamptz NOT NULL,
          ditutup_pada timestamptz,
          CONSTRAINT rangkaian_isi CHECK (jenis IN ('masuk', 'mutasi', 'keluar') AND status IN ('berjalan', 'selesai', 'batal') AND (status = 'berjalan') = (ditutup_pada IS NULL) AND (status <> 'batal' OR btrim(alasan) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_rangkaian ON hr.rangkaian (status, tanggal);
      CREATE TABLE IF NOT EXISTS hr.rangkaian_butir (
          id           uuid PRIMARY KEY,
          rangkaian_id uuid NOT NULL REFERENCES hr.rangkaian (id),
          urut         integer NOT NULL,
          bagian       text NOT NULL,
          isi          text NOT NULL,
          pj_id        text,
          pj_nama      text NOT NULL DEFAULT '',
          hasil        text,
          catatan      text NOT NULL DEFAULT '',
          oleh_nama    text,
          pada         timestamptz,
          UNIQUE (rangkaian_id, urut),
          CONSTRAINT rangkaian_butir_isi CHECK (btrim(bagian) <> '' AND btrim(isi) <> '' AND (hasil IS NULL OR hasil IN ('selesai', 'tidak_perlu')) AND (hasil IS NULL) = (pada IS NULL) AND (hasil IS DISTINCT FROM 'tidak_perlu' OR btrim(catatan) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_rangkaian_butir_pj ON hr.rangkaian_butir (pj_id) WHERE hasil IS NULL;
      CREATE TABLE IF NOT EXISTS hr.pola (
          id        uuid PRIMARY KEY,
          nama      text NOT NULL,
          jam       jsonb NOT NULL,
          toleransi smallint NOT NULL,
          aktif     boolean NOT NULL DEFAULT true,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT pola_isi CHECK (btrim(nama) <> '' AND jsonb_array_length(jam) = 7 AND toleransi BETWEEN 0 AND 120)
      );
      CREATE TABLE IF NOT EXISTS hr.pakai_pola (
          urut       bigserial PRIMARY KEY,
          id         uuid NOT NULL UNIQUE,
          lingkup    text NOT NULL,
          lingkup_id uuid,
          pola_id    uuid NOT NULL REFERENCES hr.pola (id),
          mulai      date NOT NULL,
          selesai    date,
          alasan     text NOT NULL DEFAULT '',
          oleh_nama  text NOT NULL,
          pada       timestamptz NOT NULL,
          CONSTRAINT pakai_pola_isi CHECK (lingkup IN ('semua', 'bagian', 'orang') AND (lingkup = 'semua') = (lingkup_id IS NULL) AND (selesai IS NULL OR selesai >= mulai))
      );
      CREATE TABLE IF NOT EXISTS hr.hadir (
          id            uuid PRIMARY KEY,
          karyawan_id   uuid NOT NULL REFERENCES hr.karyawan (id),
          tanggal       date NOT NULL,
          arah          text NOT NULL,
          sumber        text NOT NULL,
          pada          timestamptz NOT NULL,
          diterima_pada timestamptz NOT NULL,
          selisih_jam   integer,
          lat           double precision,
          lng           double precision,
          akurasi       double precision,
          lokasi        text NOT NULL DEFAULT '',
          kegiatan      text NOT NULL DEFAULT '',
          catatan       text NOT NULL DEFAULT '',
          oleh_id       text NOT NULL,
          oleh_nama     text NOT NULL,
          CONSTRAINT hadir_isi CHECK ((arah IN ('masuk', 'pulang') OR (arah = 'dilewati' AND sumber = 'mesin')) AND sumber IN ('aplikasi', 'mesin', 'petugas') AND (sumber <> 'petugas' OR btrim(catatan) <> '') AND (sumber <> 'aplikasi' OR btrim(lokasi) <> '' OR btrim(kegiatan) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_hadir ON hr.hadir (tanggal, karyawan_id);
      CREATE INDEX IF NOT EXISTS idx_hr_hadir_orang ON hr.hadir (karyawan_id, tanggal);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_hadir_mesin ON hr.hadir (karyawan_id, pada, diterima_pada) WHERE sumber = 'mesin';
      CREATE TABLE IF NOT EXISTS hr.hadir_tanya (
          id          uuid PRIMARY KEY,
          karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
          tanggal     date NOT NULL,
          jenis       text NOT NULL,
          rinci       text NOT NULL,
          catatan     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          CONSTRAINT hadir_tanya_isi CHECK (btrim(jenis) <> '' AND btrim(catatan) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_hr_hadir_tanya ON hr.hadir_tanya (tanggal, karyawan_id);
      CREATE TABLE IF NOT EXISTS hr.ajuan (
          id           uuid PRIMARY KEY,
          nomor        text NOT NULL UNIQUE,
          karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
          jenis        text NOT NULL,
          dari         date,
          sampai       date,
          hari         integer,
          alasan       text NOT NULL,
          isi          jsonb NOT NULL DEFAULT '{}',
          pengganti_id uuid REFERENCES hr.karyawan (id),
          lampiran_id  uuid REFERENCES hr.berkas_isi (id),
          atasan_id    uuid REFERENCES hr.karyawan (id),
          status       text NOT NULL,
          dibuat_pada  timestamptz NOT NULL,
          diubah_pada  timestamptz NOT NULL,
          CONSTRAINT ajuan_isi CHECK (jenis IN ('cuti', 'izin', 'sakit', 'lembur', 'data', 'surat') AND status IN ('atasan', 'hrd', 'disetujui', 'dilaporkan', 'selesai', 'ditolak', 'batal') AND btrim(alasan) <> ''
              AND (jenis IN ('data', 'surat') OR (dari IS NOT NULL AND sampai IS NOT NULL AND sampai >= dari)) AND (jenis = 'lembur' OR status NOT IN ('dilaporkan', 'selesai')) AND (jenis NOT IN ('cuti', 'izin', 'sakit') OR hari >= 1))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_ajuan_status ON hr.ajuan (status, dari);
      CREATE INDEX IF NOT EXISTS idx_hr_ajuan_orang ON hr.ajuan (karyawan_id, dari);
      CREATE TABLE IF NOT EXISTS hr.ajuan_event (
          id        uuid PRIMARY KEY,
          ajuan_id  uuid NOT NULL REFERENCES hr.ajuan (id),
          langkah   text NOT NULL,
          catatan   text NOT NULL DEFAULT '',
          isi       jsonb,
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hr_ajuan_event ON hr.ajuan_event (ajuan_id, pada);
      CREATE TABLE IF NOT EXISTS hr.cuti_ubah (
          id          uuid PRIMARY KEY,
          karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
          tahun       smallint NOT NULL,
          hari        integer NOT NULL,
          alasan      text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          CONSTRAINT cuti_ubah_isi CHECK (tahun BETWEEN 2020 AND 2100 AND hari <> 0 AND abs(hari) <= 365 AND btrim(alasan) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_hr_cuti_ubah ON hr.cuti_ubah (karyawan_id, tahun);
      CREATE TABLE IF NOT EXISTS hr.surat (
          id           uuid PRIMARY KEY,
          nomor        text UNIQUE,
          jenis        text NOT NULL,
          karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
          ajuan_id     uuid REFERENCES hr.ajuan (id),
          judul        text NOT NULL,
          isi          text NOT NULL,
          tanggal      date NOT NULL,
          status       text NOT NULL DEFAULT 'draf',
          dibuat_nama  text NOT NULL,
          dibuat_pada  timestamptz NOT NULL,
          diubah_pada  timestamptz NOT NULL,
          terbit_nama  text,
          terbit_pada  timestamptz,
          alasan_batal text NOT NULL DEFAULT '',
          CONSTRAINT surat_isi CHECK (btrim(judul) <> '' AND btrim(isi) <> '' AND status IN ('draf', 'terbit', 'batal') AND (status <> 'terbit' OR (btrim(nomor) <> '' AND nomor IS NOT NULL AND terbit_pada IS NOT NULL)) AND (status <> 'batal' OR btrim(alasan_batal) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_surat ON hr.surat (karyawan_id, status);
      CREATE TABLE IF NOT EXISTS hr.aduan (
          id            uuid PRIMARY KEY,
          nomor         text NOT NULL UNIQUE,
          karyawan_id   uuid NOT NULL REFERENCES hr.karyawan (id),
          pelapor_id    text NOT NULL,
          kategori      text NOT NULL,
          uraian        text NOT NULL,
          penerima_id   text NOT NULL,
          penerima_nama text NOT NULL,
          status        text NOT NULL DEFAULT 'baru',
          dibuat_pada   timestamptz NOT NULL,
          diubah_pada   timestamptz NOT NULL,
          CONSTRAINT aduan_isi CHECK (kategori IN ('atasan', 'rekan', 'keselamatan', 'penghasilan', 'pelanggaran', 'lain') AND btrim(uraian) <> '' AND status IN ('baru', 'diproses', 'selesai'))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_aduan_penerima ON hr.aduan (penerima_id, status);
      CREATE INDEX IF NOT EXISTS idx_hr_aduan_pelapor ON hr.aduan (pelapor_id);
      CREATE TABLE IF NOT EXISTS hr.aduan_event (
          id        uuid PRIMARY KEY,
          aduan_id  uuid NOT NULL REFERENCES hr.aduan (id),
          status    text NOT NULL,
          catatan   text NOT NULL,
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT aduan_event_isi CHECK (btrim(catatan) <> '')
      );
      CREATE INDEX IF NOT EXISTS idx_hr_aduan_event ON hr.aduan_event (aduan_id, pada);
      CREATE TABLE IF NOT EXISTS hr.jejak (
          id          uuid PRIMARY KEY,
          karyawan_id uuid REFERENCES hr.karyawan (id),
          jenis       text NOT NULL,
          keterangan  text NOT NULL,
          pribadi     boolean NOT NULL DEFAULT false,
          isi         jsonb,
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hr_jejak ON hr.jejak (karyawan_id, pada);
      DO $hr$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT USAGE ON SCHEMA hr TO accapi_app;
          GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA hr TO accapi_app;
          GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA hr TO accapi_app;
          GRANT UPDATE ON hr.bagian, hr.jabatan, hr.karyawan, hr.kode, hr.masa_kerja, hr.tugas, hr.berkas, hr.rangkaian, hr.rangkaian_butir, hr.pola, hr.pakai_pola, hr.ajuan, hr.surat, hr.aduan TO accapi_app;
          REVOKE DELETE, TRUNCATE ON ALL TABLES IN SCHEMA hr FROM accapi_app;
          REVOKE UPDATE ON hr.berkas_isi, hr.hadir, hr.hadir_tanya, hr.ajuan_event, hr.cuti_ubah, hr.aduan_event, hr.jejak FROM accapi_app;
        END IF;
      END $hr$;
      RESET lock_timeout;
    `,
  },
  {
    // 0085: Gaji dan hak insentif (Q372-Q378, Q380-Q384, Q395-Q405). Di skema `hr`, jadi tidak terbaca akun baca-saja di server. Kembaran db/migrations/0085_gaji.sql.
    nama: "gaji dan hak insentif",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = 'hr' AND table_name = 'insentif_hak'`,
    sql: `
      SET lock_timeout = '5s';
      CREATE SCHEMA IF NOT EXISTS hr;
      CREATE TABLE IF NOT EXISTS hr.gaji_komponen (
          id        uuid PRIMARY KEY,
          nama      text NOT NULL,
          golongan  text NOT NULL,
          posisi    integer NOT NULL DEFAULT 0,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT gaji_komponen_isi CHECK (btrim(nama) <> '' AND golongan IN ('hasil', 'potong', 'beban') AND posisi BETWEEN 0 AND 1000)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_gaji_komponen_nama ON hr.gaji_komponen (upper(nama));
      CREATE TABLE IF NOT EXISTS hr.gaji_aturan (
          id           uuid PRIMARY KEY,
          urut         bigserial NOT NULL,
          komponen_id  uuid NOT NULL REFERENCES hr.gaji_komponen (id),
          cara         text NOT NULL,
          aturan       jsonb NOT NULL DEFAULT '{}',
          mulai        date NOT NULL,
          alasan       text NOT NULL,
          status       text NOT NULL DEFAULT 'usul',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          putus_id     text,
          putus_nama   text,
          putus_pada   timestamptz,
          putus_alasan text NOT NULL DEFAULT '',
          CONSTRAINT gaji_aturan_isi CHECK (cara IN ('tetap', 'hari', 'telat', 'lembur', 'persen', 'isian', 'angsuran', 'insentif') AND btrim(alasan) <> '' AND status IN ('usul', 'sah', 'tolak', 'batal') AND (status = 'usul') = (putus_pada IS NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_gaji_aturan_usul ON hr.gaji_aturan (komponen_id) WHERE status = 'usul';
      CREATE INDEX IF NOT EXISTS idx_hr_gaji_aturan ON hr.gaji_aturan (komponen_id, mulai);
      CREATE TABLE IF NOT EXISTS hr.gaji_nilai (
          id           uuid PRIMARY KEY,
          urut         bigserial NOT NULL,
          komponen_id  uuid NOT NULL REFERENCES hr.gaji_komponen (id),
          lingkup      text NOT NULL,
          lingkup_id   uuid,
          nilai        numeric(18, 4),
          pokok        numeric(18, 0),
          pinjaman     uuid,
          mulai        date NOT NULL,
          selesai      date,
          alasan       text NOT NULL,
          status       text NOT NULL DEFAULT 'usul',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          putus_id     text,
          putus_nama   text,
          putus_pada   timestamptz,
          putus_alasan text NOT NULL DEFAULT '',
          CONSTRAINT gaji_nilai_isi CHECK (lingkup IN ('semua', 'bagian', 'jabatan', 'orang') AND (lingkup = 'semua') = (lingkup_id IS NULL) AND (nilai IS NULL OR nilai >= 0) AND (pokok IS NULL OR (pokok > 0 AND lingkup = 'orang')) AND (selesai IS NULL OR selesai >= mulai) AND btrim(alasan) <> '' AND status IN ('usul', 'sah', 'tolak', 'batal') AND (status = 'usul') = (putus_pada IS NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_gaji_nilai ON hr.gaji_nilai (status, komponen_id, mulai);
      CREATE TABLE IF NOT EXISTS hr.gaji_periode (
          id            uuid PRIMARY KEY,
          bulan         text NOT NULL UNIQUE,
          absen_dari    date NOT NULL,
          absen_sampai  date NOT NULL,
          lembur_dari   date NOT NULL,
          lembur_sampai date NOT NULL,
          bayar         date NOT NULL,
          catatan       text NOT NULL DEFAULT '',
          oleh_nama     text NOT NULL,
          pada          timestamptz NOT NULL,
          diubah_pada   timestamptz NOT NULL,
          sama_id       text,
          sama_nama     text,
          sama_pada     timestamptz,
          sama_alasan   text NOT NULL DEFAULT '',
          CONSTRAINT gaji_periode_isi CHECK (bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND absen_sampai BETWEEN absen_dari AND absen_dari + 61 AND lembur_sampai BETWEEN lembur_dari AND lembur_dari + 61 AND (sama_id IS NULL) = (sama_pada IS NULL))
      );
      CREATE TABLE IF NOT EXISTS hr.gaji_orang (
          periode_id    uuid NOT NULL REFERENCES hr.gaji_periode (id),
          karyawan_id   uuid NOT NULL REFERENCES hr.karyawan (id),
          nomor         text NOT NULL,
          nama          text NOT NULL,
          jabatan       text NOT NULL DEFAULT '',
          bagian        text NOT NULL DEFAULT '',
          rekening      text NOT NULL DEFAULT '',
          baris         jsonb NOT NULL,
          kurang        jsonb NOT NULL DEFAULT '[]',
          masalah       jsonb NOT NULL DEFAULT '[]',
          hasil         numeric(18, 0) NOT NULL,
          potong        numeric(18, 0) NOT NULL,
          beban         numeric(18, 0) NOT NULL,
          bersih        numeric(18, 0) NOT NULL,
          sidik         text NOT NULL,
          status        text NOT NULL DEFAULT 'draf',
          tahan         text NOT NULL DEFAULT '',
          penjelasan    text NOT NULL DEFAULT '',
          hitung_id     text NOT NULL,
          hitung_nama   text NOT NULL,
          hitung_pada   timestamptz NOT NULL,
          periksa_id    text,
          periksa_nama  text,
          periksa_pada  timestamptz,
          sah_id        text,
          sah_nama      text,
          sah_pada      timestamptz,
          sah_alasan    text NOT NULL DEFAULT '',
          dibayar_pada  date,
          rujukan       text NOT NULL DEFAULT '',
          bayar_catatan text NOT NULL DEFAULT '',
          bayar_nama    text,
          diubah_pada   timestamptz NOT NULL,
          PRIMARY KEY (periode_id, karyawan_id),
          CONSTRAINT gaji_orang_isi CHECK (status IN ('draf', 'diperiksa', 'disetujui', 'siap', 'proses', 'bank', 'gagal', 'terbayar') AND bersih = hasil - potong AND (status = 'draf' OR periksa_pada IS NOT NULL) AND (status IN ('draf', 'diperiksa') OR (sah_pada IS NOT NULL AND bersih >= 0)) AND (status <> 'terbayar' OR (dibayar_pada IS NOT NULL AND btrim(rujukan) <> '')))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_gaji_orang ON hr.gaji_orang (karyawan_id, status);
      CREATE TABLE IF NOT EXISTS hr.gaji_isian (
          id           uuid PRIMARY KEY,
          periode_id   uuid NOT NULL REFERENCES hr.gaji_periode (id),
          karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
          komponen_id  uuid REFERENCES hr.gaji_komponen (id),
          nama         text NOT NULL,
          nilai        numeric(18, 0) NOT NULL,
          asal_id      uuid REFERENCES hr.gaji_periode (id),
          hak          text,
          hak_bruto    numeric(18, 0),
          alasan       text NOT NULL DEFAULT '',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          batal_alasan text NOT NULL DEFAULT '',
          CONSTRAINT gaji_isian_isi CHECK (btrim(nama) <> '' AND asal_id IS DISTINCT FROM periode_id AND (hak IS NULL) = (hak_bruto IS NULL) AND ((komponen_id IS NOT NULL AND nilai >= 0) OR (komponen_id IS NULL AND (nilai <> 0 OR hak IS NOT NULL) AND btrim(alasan) <> '')))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_gaji_isian ON hr.gaji_isian (periode_id, karyawan_id, komponen_id) WHERE komponen_id IS NOT NULL AND batal_alasan = '';
      CREATE INDEX IF NOT EXISTS idx_hr_gaji_isian ON hr.gaji_isian (periode_id, karyawan_id);
      CREATE TABLE IF NOT EXISTS hr.gaji_banding (
          periode_id  uuid NOT NULL REFERENCES hr.gaji_periode (id),
          karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
          isi         jsonb NOT NULL,
          total       numeric(18, 0) NOT NULL,
          berkas      text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          PRIMARY KEY (periode_id, karyawan_id)
      );
      CREATE TABLE IF NOT EXISTS hr.gaji_tanya (
          id          uuid PRIMARY KEY,
          periode_id  uuid NOT NULL,
          karyawan_id uuid NOT NULL,
          tanya       text NOT NULL,
          pada        timestamptz NOT NULL,
          jawab       text,
          jawab_nama  text,
          jawab_pada  timestamptz,
          FOREIGN KEY (periode_id, karyawan_id) REFERENCES hr.gaji_orang (periode_id, karyawan_id),
          CONSTRAINT gaji_tanya_isi CHECK (btrim(tanya) <> '' AND (jawab IS NULL) = (jawab_pada IS NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_gaji_tanya ON hr.gaji_tanya (periode_id, karyawan_id);
      CREATE TABLE IF NOT EXISTS hr.gaji_jejak (
          id          bigserial PRIMARY KEY,
          periode_id  uuid REFERENCES hr.gaji_periode (id),
          karyawan_id uuid REFERENCES hr.karyawan (id),
          jenis       text NOT NULL,
          keterangan  text NOT NULL,
          isi         jsonb,
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hr_gaji_jejak ON hr.gaji_jejak (periode_id, karyawan_id, id);
      CREATE TABLE IF NOT EXISTS hr.insentif_hak (
          id           uuid PRIMARY KEY,
          sales_code   text NOT NULL,
          sales_name   text NOT NULL,
          principle    text NOT NULL,
          branch       text NOT NULL,
          tahun        integer NOT NULL,
          bulan        integer NOT NULL,
          karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
          periode_id   uuid NOT NULL REFERENCES hr.gaji_periode (id),
          bruto        numeric(18, 0) NOT NULL,
          pph          numeric(18, 0) NOT NULL,
          cara         text NOT NULL,
          alasan       text NOT NULL DEFAULT '',
          status       text NOT NULL DEFAULT 'gaji',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          lepas_alasan text NOT NULL DEFAULT '',
          CONSTRAINT insentif_hak_isi CHECK (btrim(sales_code) <> '' AND bulan BETWEEN 1 AND 12 AND tahun BETWEEN 2020 AND 2100 AND bruto > 0 AND pph >= 0 AND pph <= bruto AND cara IN ('transaksi', 'hari', 'target', 'sendiri', 'penuh') AND status IN ('gaji', 'dibayar', 'lepas') AND (status <> 'lepas' OR btrim(lepas_alasan) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_insentif_hak ON hr.insentif_hak (sales_code, principle, tahun, bulan, karyawan_id) WHERE status <> 'lepas';
      CREATE INDEX IF NOT EXISTS idx_hr_insentif_hak_periode ON hr.insentif_hak (periode_id, karyawan_id);
      DO $gaji$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT USAGE ON SCHEMA hr TO accapi_app;
          GRANT SELECT, INSERT ON hr.gaji_komponen, hr.gaji_aturan, hr.gaji_nilai, hr.gaji_periode, hr.gaji_orang, hr.gaji_isian, hr.gaji_banding, hr.gaji_tanya, hr.gaji_jejak, hr.insentif_hak TO accapi_app;
          GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA hr TO accapi_app;
          GRANT UPDATE ON hr.gaji_komponen, hr.gaji_aturan, hr.gaji_nilai, hr.gaji_periode, hr.gaji_orang, hr.gaji_isian, hr.gaji_banding, hr.gaji_tanya, hr.insentif_hak TO accapi_app;
          REVOKE DELETE, TRUNCATE ON hr.gaji_komponen, hr.gaji_aturan, hr.gaji_nilai, hr.gaji_periode, hr.gaji_orang, hr.gaji_isian, hr.gaji_banding, hr.gaji_tanya, hr.gaji_jejak, hr.insentif_hak FROM accapi_app;
          REVOKE UPDATE ON hr.gaji_jejak FROM accapi_app;
        END IF;
      END $gaji$;
      RESET lock_timeout;
    `,
  },
  {
    // 0086: Kinerja, rekrutmen, dan pelatihan (Q385-Q394, Q406-Q413, Q415-Q431, Q435, Q436, Q440, Q441). Di skema `hr`, jadi tidak terbaca akun baca-saja di server. Kembaran db/migrations/0086_kinerja_rekrutmen_pelatihan.sql.
    nama: "kinerja, rekrutmen, dan pelatihan",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = 'hr' AND table_name = 'rencana'`,
    sql: `
      SET lock_timeout = '5s';

      CREATE SCHEMA IF NOT EXISTS hr;

      -- Ukuran, bobot, dan target satu jabatan. Berlaku sejak bulan mulai; perubahan membuat susunan baru.
      CREATE TABLE IF NOT EXISTS hr.kinerja_susunan (
          id           uuid PRIMARY KEY,
          urut         bigserial NOT NULL,
          jabatan_id   uuid NOT NULL REFERENCES hr.jabatan (id),
          mulai        date NOT NULL,
          butir        jsonb NOT NULL,
          alasan       text NOT NULL,
          status       text NOT NULL DEFAULT 'usul',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          putus_id     text,
          putus_nama   text,
          putus_pada   timestamptz,
          putus_alasan text NOT NULL DEFAULT '',
          CONSTRAINT kinerja_susunan_isi CHECK (extract(day FROM mulai) = 1 AND jsonb_typeof(butir) = 'array' AND status IN ('usul', 'sah', 'tolak', 'batal') AND (status = 'usul') = (putus_pada IS NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_kinerja_susunan_usul ON hr.kinerja_susunan (jabatan_id) WHERE status = 'usul';
      CREATE INDEX IF NOT EXISTS idx_hr_kinerja_susunan ON hr.kinerja_susunan (jabatan_id, mulai);

      -- Penilaian satu orang untuk satu masa. Sejak dikirim, angkanya hanya berubah lewat jawaban keberatan.
      CREATE TABLE IF NOT EXISTS hr.kinerja_nilai (
          id              uuid PRIMARY KEY,
          karyawan_id     uuid NOT NULL REFERENCES hr.karyawan (id),
          jenis           text NOT NULL,
          masa            text NOT NULL,
          jabatan_id      uuid REFERENCES hr.jabatan (id),
          jabatan         text NOT NULL DEFAULT '',
          susunan_id      uuid REFERENCES hr.kinerja_susunan (id),
          penilai_id      uuid REFERENCES hr.karyawan (id),
          butir           jsonb NOT NULL,
          bulanan         jsonb NOT NULL DEFAULT '[]',
          nilai           numeric(6, 1),
          terhitung       smallint NOT NULL DEFAULT 0,
          hasil           text NOT NULL DEFAULT '',
          hambatan        text NOT NULL DEFAULT '',
          dukungan        text NOT NULL DEFAULT '',
          status          text NOT NULL DEFAULT 'draf',
          tanggapan       text NOT NULL DEFAULT '',
          ditanggapi_pada timestamptz,
          alasan          text NOT NULL DEFAULT '',
          oleh_id         text NOT NULL,
          oleh_nama       text NOT NULL,
          pada            timestamptz NOT NULL,
          dikirim_nama    text,
          dikirim_pada    timestamptz,
          selesai_nama    text,
          selesai_pada    timestamptz,
          diubah_pada     timestamptz NOT NULL,
          CONSTRAINT kinerja_nilai_isi CHECK (jenis IN ('bulan', 'kuartal', 'tahun') AND masa ~ '^[0-9]{4}(-(0[1-9]|1[0-2]|K[1-4]))?$' AND jsonb_typeof(butir) = 'array' AND jsonb_typeof(bulanan) = 'array' AND terhitung BETWEEN 0 AND 100
              AND status IN ('draf', 'dikirim', 'selesai', 'batal') AND (status <> 'dikirim' OR dikirim_pada IS NOT NULL) AND (status = 'selesai') = (selesai_pada IS NOT NULL) AND (status <> 'batal' OR btrim(alasan) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_kinerja_nilai ON hr.kinerja_nilai (karyawan_id, masa) WHERE status <> 'batal';
      CREATE INDEX IF NOT EXISTS idx_hr_kinerja_nilai ON hr.kinerja_nilai (masa, status);

      -- Keberatan karyawan atas satu ukuran, beserta jawabannya.
      CREATE TABLE IF NOT EXISTS hr.kinerja_keberatan (
          id         uuid PRIMARY KEY,
          nilai_id   uuid NOT NULL REFERENCES hr.kinerja_nilai (id),
          butir      text NOT NULL,
          nama       text NOT NULL,
          isi        text NOT NULL,
          pada       timestamptz NOT NULL,
          jawab      text,
          lama       numeric(18, 2),
          baru       numeric(18, 2),
          jawab_id   text,
          jawab_nama text,
          jawab_pada timestamptz,
          CONSTRAINT kinerja_keberatan_isi CHECK (btrim(butir) <> '' AND btrim(isi) <> '' AND (jawab IS NULL) = (jawab_pada IS NULL) AND (jawab IS NULL OR btrim(jawab) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_kinerja_keberatan ON hr.kinerja_keberatan (nilai_id, butir) WHERE jawab IS NULL;
      CREATE INDEX IF NOT EXISTS idx_hr_kinerja_keberatan ON hr.kinerja_keberatan (nilai_id);

      -- Tanggung jawab, syarat, soal tes, dan pertanyaan wawancara satu jabatan.
      CREATE TABLE IF NOT EXISTS hr.uraian_jabatan (
          id           uuid PRIMARY KEY,
          urut         bigserial NOT NULL,
          jabatan_id   uuid NOT NULL REFERENCES hr.jabatan (id),
          isi          jsonb NOT NULL,
          alasan       text NOT NULL,
          status       text NOT NULL DEFAULT 'usul',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          putus_id     text,
          putus_nama   text,
          putus_pada   timestamptz,
          putus_alasan text NOT NULL DEFAULT '',
          CONSTRAINT uraian_jabatan_isi CHECK (jsonb_typeof(isi) = 'object' AND status IN ('usul', 'sah', 'tolak', 'batal') AND (status = 'usul') = (putus_pada IS NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_uraian_jabatan_usul ON hr.uraian_jabatan (jabatan_id) WHERE status = 'usul';
      CREATE INDEX IF NOT EXISTS idx_hr_uraian_jabatan ON hr.uraian_jabatan (jabatan_id, urut);

      -- Permintaan karyawan dari kepala bagian.
      CREATE TABLE IF NOT EXISTS hr.butuh (
          id           uuid PRIMARY KEY,
          nomor        text NOT NULL UNIQUE,
          jabatan_id   uuid NOT NULL REFERENCES hr.jabatan (id),
          jumlah       smallint NOT NULL,
          alasan       text NOT NULL,
          kemampuan    text NOT NULL,
          sebelum      date NOT NULL,
          mendesak     boolean NOT NULL DEFAULT false,
          anggaran     numeric(18, 0),
          uraian_id    uuid REFERENCES hr.uraian_jabatan (id),
          status       text NOT NULL DEFAULT 'diajukan',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          putus_id     text,
          putus_nama   text,
          putus_pada   timestamptz,
          putus_alasan text NOT NULL DEFAULT '',
          ditutup_pada timestamptz,
          CONSTRAINT butuh_isi CHECK (jumlah BETWEEN 1 AND 100 AND btrim(alasan) <> '' AND btrim(kemampuan) <> '' AND (anggaran IS NULL OR anggaran >= 0) AND status IN ('diajukan', 'disetujui', 'ditolak', 'terpenuhi', 'batal')
              AND (status NOT IN ('disetujui', 'ditolak', 'terpenuhi') OR putus_pada IS NOT NULL) AND (status IN ('ditolak', 'terpenuhi', 'batal')) = (ditutup_pada IS NOT NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(putus_alasan) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_butuh ON hr.butuh (status, sebelum);

      CREATE TABLE IF NOT EXISTS hr.kandidat (
          id          uuid PRIMARY KEY,
          butuh_id    uuid NOT NULL REFERENCES hr.butuh (id),
          nama        text NOT NULL,
          no_hp       text NOT NULL DEFAULT '',
          email       text NOT NULL DEFAULT '',
          asal        text NOT NULL,
          melamar     date NOT NULL,
          biaya       numeric(18, 0) NOT NULL DEFAULT 0,
          berkas_id   uuid REFERENCES hr.berkas_isi (id),
          tahap       text NOT NULL DEFAULT 'lamaran',
          status      text NOT NULL DEFAULT 'berjalan',
          alasan      text NOT NULL DEFAULT '',
          karyawan_id uuid REFERENCES hr.karyawan (id),
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          diubah_pada timestamptz NOT NULL,
          CONSTRAINT kandidat_isi CHECK (btrim(nama) <> '' AND btrim(asal) <> '' AND biaya >= 0 AND tahap IN ('lamaran', 'administrasi', 'tes', 'wawancara_hrd', 'wawancara_user', 'persetujuan', 'penawaran', 'diterima')
              AND status IN ('berjalan', 'diterima', 'berhenti', 'mundur') AND (status = 'diterima') = (karyawan_id IS NOT NULL) AND (status = 'diterima') = (tahap = 'diterima') AND (status NOT IN ('berhenti', 'mundur') OR btrim(alasan) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_kandidat ON hr.kandidat (butuh_id, status);

      -- Hasil tiap tahap; tidak pernah diubah, yang keliru ditambah catatan baru.
      CREATE TABLE IF NOT EXISTS hr.kandidat_tahap (
          id          uuid PRIMARY KEY,
          kandidat_id uuid NOT NULL REFERENCES hr.kandidat (id),
          tahap       text NOT NULL,
          putusan     text NOT NULL,
          nilai       jsonb NOT NULL DEFAULT '[]',
          catatan     text NOT NULL DEFAULT '',
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          CONSTRAINT kandidat_tahap_isi CHECK (putusan IN ('lanjut', 'berhenti', 'mundur', 'catatan') AND jsonb_typeof(nilai) = 'array')
      );
      CREATE INDEX IF NOT EXISTS idx_hr_kandidat_tahap ON hr.kandidat_tahap (kandidat_id, pada);

      -- Materi pelatihan, bisa ditautkan ke SOP (super_ai_panduan). soal memuat kunci jawabannya, jadi tidak pernah dikirim utuh ke yang belajar.
      CREATE TABLE IF NOT EXISTS hr.materi (
          id           uuid PRIMARY KEY,
          kode         text NOT NULL,
          versi        integer NOT NULL,
          judul        text NOT NULL,
          isi          text NOT NULL DEFAULT '',
          tautan       text NOT NULL DEFAULT '',
          berkas_id    uuid REFERENCES hr.berkas_isi (id),
          sop_kode     text NOT NULL DEFAULT '',
          sop_versi    integer,
          jabatan      jsonb NOT NULL DEFAULT '[]',
          wajib        boolean NOT NULL DEFAULT false,
          akses        jsonb NOT NULL DEFAULT '[]',
          soal         jsonb NOT NULL DEFAULT '[]',
          lulus        smallint NOT NULL DEFAULT 80,
          ulang_bulan  smallint,
          perubahan    text NOT NULL DEFAULT '',
          ulangi       boolean NOT NULL DEFAULT true,
          batas_hari   smallint NOT NULL DEFAULT 14,
          status       text NOT NULL DEFAULT 'draf',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          putus_id     text,
          putus_nama   text,
          putus_pada   timestamptz,
          putus_alasan text NOT NULL DEFAULT '',
          UNIQUE (kode, versi),
          CONSTRAINT materi_isi CHECK (kode ~ '^[A-Z0-9-]{2,30}$' AND versi >= 1 AND btrim(judul) <> '' AND (btrim(isi) <> '' OR btrim(tautan) <> '' OR berkas_id IS NOT NULL OR sop_kode <> '') AND (sop_kode = '') = (sop_versi IS NULL) AND jsonb_typeof(jabatan) = 'array' AND jsonb_typeof(akses) = 'array' AND jsonb_typeof(soal) = 'array'
              AND lulus BETWEEN 1 AND 100 AND (ulang_bulan IS NULL OR ulang_bulan BETWEEN 1 AND 60) AND batas_hari BETWEEN 1 AND 365 AND status IN ('draf', 'terbit', 'diganti', 'dicabut') AND (status = 'draf') = (putus_pada IS NULL) AND (status <> 'dicabut' OR btrim(putus_alasan) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_materi_draf ON hr.materi (kode) WHERE status = 'draf';
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_materi_terbit ON hr.materi (kode) WHERE status = 'terbit';

      CREATE TABLE IF NOT EXISTS hr.belajar (
          id          uuid PRIMARY KEY,
          materi_id   uuid NOT NULL REFERENCES hr.materi (id),
          karyawan_id uuid NOT NULL REFERENCES hr.karyawan (id),
          jawaban     jsonb NOT NULL DEFAULT '[]',
          nilai       smallint NOT NULL,
          lulus       boolean NOT NULL,
          pada        timestamptz NOT NULL,
          CONSTRAINT belajar_isi CHECK (nilai BETWEEN 0 AND 100 AND jsonb_typeof(jawaban) = 'array')
      );
      CREATE INDEX IF NOT EXISTS idx_hr_belajar ON hr.belajar (karyawan_id, materi_id, pada);

      CREATE TABLE IF NOT EXISTS hr.kemampuan (
          id        uuid PRIMARY KEY,
          nama      text NOT NULL,
          bagian_id uuid NOT NULL REFERENCES hr.bagian (id),
          penting   boolean NOT NULL DEFAULT false,
          perlu     jsonb NOT NULL DEFAULT '{}',
          aktif     boolean NOT NULL DEFAULT true,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT kemampuan_isi CHECK (btrim(nama) <> '' AND jsonb_typeof(perlu) = 'object')
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_kemampuan_nama ON hr.kemampuan (bagian_id, upper(nama)) WHERE aktif;

      -- Yang terakhir yang berlaku; perubahan menambah baris.
      CREATE TABLE IF NOT EXISTS hr.kemampuan_orang (
          id           uuid PRIMARY KEY,
          urut         bigserial NOT NULL,
          kemampuan_id uuid NOT NULL REFERENCES hr.kemampuan (id),
          karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
          tingkat      smallint NOT NULL,
          mentor       boolean NOT NULL DEFAULT false,
          bukti        text NOT NULL,
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          CONSTRAINT kemampuan_orang_isi CHECK (tingkat BETWEEN 0 AND 4 AND btrim(bukti) <> '' AND (NOT mentor OR tingkat >= 3))
      );
      CREATE INDEX IF NOT EXISTS idx_hr_kemampuan_orang ON hr.kemampuan_orang (karyawan_id, kemampuan_id, urut);

      CREATE TABLE IF NOT EXISTS hr.rencana (
          id           uuid PRIMARY KEY,
          karyawan_id  uuid NOT NULL REFERENCES hr.karyawan (id),
          kemampuan_id uuid NOT NULL REFERENCES hr.kemampuan (id),
          tingkat      smallint NOT NULL,
          langkah      text NOT NULL,
          materi_kode  text NOT NULL DEFAULT '',
          mentor_id    uuid REFERENCES hr.karyawan (id),
          batas        date NOT NULL,
          status       text NOT NULL DEFAULT 'berjalan',
          hasil        text NOT NULL DEFAULT '',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          ditutup_nama text,
          ditutup_pada timestamptz,
          CONSTRAINT rencana_isi CHECK (tingkat BETWEEN 1 AND 4 AND btrim(langkah) <> '' AND mentor_id IS DISTINCT FROM karyawan_id AND status IN ('berjalan', 'selesai', 'batal') AND (status = 'berjalan') = (ditutup_pada IS NULL) AND (status = 'berjalan' OR btrim(hasil) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_rencana ON hr.rencana (karyawan_id, kemampuan_id) WHERE status = 'berjalan';

      -- SOP (Q423): pemilik proses, pengecualian, dan dokumen pendukung.
      ALTER TABLE super_ai_panduan ADD COLUMN IF NOT EXISTS pemilik text NOT NULL DEFAULT '';
      ALTER TABLE super_ai_panduan ADD COLUMN IF NOT EXISTS pengecualian text NOT NULL DEFAULT '';
      ALTER TABLE super_ai_panduan ADD COLUMN IF NOT EXISTS dokumen text NOT NULL DEFAULT '';

      DO $kinerja$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT USAGE ON SCHEMA hr TO accapi_app;
          GRANT SELECT, INSERT ON hr.kinerja_susunan, hr.kinerja_nilai, hr.kinerja_keberatan, hr.uraian_jabatan, hr.butuh, hr.kandidat, hr.kandidat_tahap, hr.materi, hr.belajar, hr.kemampuan, hr.kemampuan_orang, hr.rencana TO accapi_app;
          GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA hr TO accapi_app;
          GRANT UPDATE ON hr.kinerja_susunan, hr.kinerja_nilai, hr.kinerja_keberatan, hr.uraian_jabatan, hr.butuh, hr.kandidat, hr.materi, hr.kemampuan, hr.rencana TO accapi_app;
          REVOKE DELETE, TRUNCATE ON hr.kinerja_susunan, hr.kinerja_nilai, hr.kinerja_keberatan, hr.uraian_jabatan, hr.butuh, hr.kandidat, hr.kandidat_tahap, hr.materi, hr.belajar, hr.kemampuan, hr.kemampuan_orang, hr.rencana FROM accapi_app;
          REVOKE UPDATE ON hr.kandidat_tahap, hr.belajar, hr.kemampuan_orang FROM accapi_app;
          -- Hanya pemiliknya yang bisa dipindah, saat data karyawan dobel digabungkan.
          GRANT UPDATE (karyawan_id) ON hr.belajar TO accapi_app;
        END IF;
      END $kinerja$;
      RESET lock_timeout;
    `,
  },
  {
    // 0087: Urusan Umum (Q468-Q534): permintaan, pembelian, barang kantor, aset, serah terima, perbaikan, kendaraan, hitung aset. Kembaran db/migrations/0087_urusan_umum.sql.
    nama: "urusan umum",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'umum_jejak'`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS umum_berkas (
          id        uuid PRIMARY KEY,
          nama      text NOT NULL,
          tipe      text NOT NULL,
          ukuran    integer NOT NULL,
          isi       bytea NOT NULL,
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT umum_berkas_isi CHECK (tipe IN ('application/pdf', 'image/jpeg', 'image/png') AND ukuran > 0)
      );

      CREATE TABLE IF NOT EXISTS umum_barang (
          id        uuid PRIMARY KEY,
          nama      text NOT NULL,
          jenis     text NOT NULL,
          satuan    text NOT NULL,
          lokasi    text NOT NULL DEFAULT '',
          minimum   numeric(14,2),
          ket       text NOT NULL DEFAULT '',
          aktif     boolean NOT NULL DEFAULT true,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT umum_barang_isi CHECK (btrim(nama) <> '' AND btrim(satuan) <> '' AND jenis IN ('habis', 'ulang', 'suku') AND (minimum IS NULL OR minimum >= 0))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_barang_nama ON umum_barang (upper(nama)) WHERE aktif;

      CREATE TABLE IF NOT EXISTS umum_aset (
          id             uuid PRIMARY KEY,
          kode           text NOT NULL,
          nama           text NOT NULL,
          kelompok       text NOT NULL,
          merek          text NOT NULL DEFAULT '',
          seri           text NOT NULL DEFAULT '',
          milik          text NOT NULL,
          pemilik        text NOT NULL DEFAULT '',
          lokasi         text NOT NULL DEFAULT '',
          kondisi        text NOT NULL DEFAULT 'baik',
          kelengkapan    text NOT NULL DEFAULT '',
          perolehan      date,
          harga          numeric(18,2),
          pemasok        text NOT NULL DEFAULT '',
          faktur_no      text NOT NULL DEFAULT '',
          aset_accurate  text NOT NULL DEFAULT '',
          garansi_sampai date,
          ket            text NOT NULL DEFAULT '',
          foto_id        uuid REFERENCES umum_berkas (id),
          kendaraan_id   bigint REFERENCES kirim_kendaraan (id),
          induk_id       uuid REFERENCES umum_aset (id),
          km_pasang      integer,
          km_total       integer NOT NULL DEFAULT 0,
          minta_id       uuid,
          dibuat_nama    text NOT NULL,
          dibuat_pada    timestamptz NOT NULL,
          diubah_pada    timestamptz NOT NULL,
          CONSTRAINT umum_aset_isi CHECK (kode ~ '^AST-[0-9]{4,}$' AND btrim(nama) <> '' AND milik IN ('sendiri', 'sewa', 'titipan') AND kondisi IN ('baik', 'kurang', 'rusak', 'hilang', 'dilepas')
              AND kelompok IN ('komputer', 'ponsel', 'printer', 'mebel', 'alat', 'ac', 'kendaraan', 'ban', 'bangunan', 'lainnya') AND (harga IS NULL OR harga >= 0) AND (milik = 'sendiri' OR btrim(pemilik) <> '')
              AND (kendaraan_id IS NULL OR kelompok = 'kendaraan') AND (induk_id IS NULL OR (kelompok = 'ban' AND km_pasang IS NOT NULL AND induk_id <> id)) AND km_total >= 0)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_aset_kode ON umum_aset (kode);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_aset_seri ON umum_aset (upper(seri)) WHERE seri <> '';
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_aset_kendaraan ON umum_aset (kendaraan_id) WHERE kendaraan_id IS NOT NULL;

      -- Serah terima dua pihak (Q498, Q499). ke_id kosong = kembali ke petugas umum. Pemegang sekarang = yang terakhir diterima.
      CREATE TABLE IF NOT EXISTS umum_pegang (
          id            uuid PRIMARY KEY,
          urut          bigserial NOT NULL,
          aset_id       uuid NOT NULL REFERENCES umum_aset (id),
          dari_id       uuid,
          ke_id         uuid,
          kondisi       text NOT NULL,
          kelengkapan   text NOT NULL DEFAULT '',
          ket           text NOT NULL DEFAULT '',
          lokasi        text NOT NULL DEFAULT '',
          km            integer,
          bbm           text NOT NULL DEFAULT '',
          foto_id       uuid REFERENCES umum_berkas (id),
          kembali       date,
          status        text NOT NULL,
          oleh_id       text NOT NULL,
          oleh_nama     text NOT NULL,
          pada          timestamptz NOT NULL,
          diterima_nama text,
          diterima_pada timestamptz,
          jawab         text NOT NULL DEFAULT '',
          minta_id      uuid,
          CONSTRAINT umum_pegang_isi CHECK (kondisi IN ('baik', 'kurang', 'rusak') AND status IN ('menunggu', 'diterima', 'ditolak', 'batal') AND (status = 'menunggu') = (diterima_pada IS NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(jawab) <> '') AND (km IS NULL OR km >= 0))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_pegang_tunggu ON umum_pegang (aset_id) WHERE status = 'menunggu';
      CREATE INDEX IF NOT EXISTS idx_umum_pegang_aset ON umum_pegang (aset_id, urut);
      CREATE INDEX IF NOT EXISTS idx_umum_pegang_ke ON umum_pegang (ke_id, status);

      -- Laporan rusak dan perbaikannya (Q524-Q534). Biayanya dijumlahkan dari pembelian dan suku cadang yang menunjuk ke sini, bukan diketik lagi.
      CREATE TABLE IF NOT EXISTS umum_rusak (
          id             uuid PRIMARY KEY,
          nomor          text NOT NULL,
          aset_id        uuid REFERENCES umum_aset (id),
          lokasi         text NOT NULL DEFAULT '',
          gejala         text NOT NULL,
          bahaya         boolean NOT NULL DEFAULT false,
          berhenti       boolean NOT NULL DEFAULT false,
          cadangan       boolean NOT NULL DEFAULT false,
          foto_id        uuid REFERENCES umum_berkas (id),
          status         text NOT NULL DEFAULT 'dilapor',
          karyawan_id    uuid,
          oleh_id        text NOT NULL,
          oleh_nama      text NOT NULL,
          pada           timestamptz NOT NULL,
          pelaksana      text NOT NULL DEFAULT '',
          pic_id         text,
          pic_nama       text NOT NULL DEFAULT '',
          janji          date,
          sebab          text NOT NULL DEFAULT '',
          tindakan       text NOT NULL DEFAULT '',
          garansi_sampai date,
          selesai_pada   timestamptz,
          ditutup_nama   text,
          ditutup_pada   timestamptz,
          tutup_ket      text NOT NULL DEFAULT '',
          CONSTRAINT umum_rusak_isi CHECK (nomor ~ '^RK-[0-9]{4}-[0-9]{3,}$' AND btrim(gejala) <> '' AND (aset_id IS NOT NULL OR btrim(lokasi) <> '') AND status IN ('dilapor', 'ditangani', 'selesai', 'ditutup', 'batal')
              AND (status IN ('selesai', 'ditutup')) = (selesai_pada IS NOT NULL) AND (status IN ('ditutup', 'batal')) = (ditutup_pada IS NOT NULL) AND (status NOT IN ('selesai', 'ditutup') OR (btrim(sebab) <> '' AND btrim(tindakan) <> '')) AND (status <> 'batal' OR btrim(tutup_ket) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_rusak_nomor ON umum_rusak (nomor);
      CREATE INDEX IF NOT EXISTS idx_umum_rusak_aset ON umum_rusak (aset_id, pada);
      CREATE INDEX IF NOT EXISTS idx_umum_rusak_buka ON umum_rusak (status) WHERE status IN ('dilapor', 'ditangani', 'selesai');

      -- Pembelian (Q471, Q473, Q475): satu pembelian memenuhi satu atau beberapa permintaan.
      CREATE TABLE IF NOT EXISTS umum_beli (
          id          uuid PRIMARY KEY,
          nomor       text NOT NULL,
          nilai       numeric(18,2) NOT NULL,
          tawaran     jsonb NOT NULL,
          pilih       smallint NOT NULL,
          alasan      text NOT NULL DEFAULT '',
          mendesak    boolean NOT NULL DEFAULT false,
          status      text NOT NULL DEFAULT 'menunggu',
          ulang       text NOT NULL DEFAULT '',
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          putus_id    text,
          putus_nama  text,
          putus_pada  timestamptz,
          putus_ket   text NOT NULL DEFAULT '',
          atas        boolean,
          datang_pada date,
          datang_nama text,
          datang_nilai numeric(18,2),
          faktur_no   text NOT NULL DEFAULT '',
          nota_id     uuid REFERENCES umum_berkas (id),
          CONSTRAINT umum_beli_isi CHECK (nomor ~ '^BL-[0-9]{4}-[0-9]{3,}$' AND nilai > 0 AND jsonb_typeof(tawaran) = 'array' AND jsonb_array_length(tawaran) > 0 AND pilih >= 0 AND pilih < jsonb_array_length(tawaran) AND status IN ('menunggu', 'disetujui', 'datang', 'ditolak', 'batal')
              AND (status = 'menunggu') = (putus_pada IS NULL) AND (status = 'datang') = (datang_pada IS NOT NULL) AND (status = 'datang') = (datang_nilai IS NOT NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(putus_ket) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_beli_nomor ON umum_beli (nomor);

      CREATE TABLE IF NOT EXISTS umum_minta (
          id          uuid PRIMARY KEY,
          nomor       text NOT NULL,
          jenis       text NOT NULL,
          barang_id   uuid REFERENCES umum_barang (id),
          rusak_id    uuid REFERENCES umum_rusak (id),
          nama        text NOT NULL,
          spek        text NOT NULL DEFAULT '',
          jumlah      numeric(14,2) NOT NULL,
          satuan      text NOT NULL DEFAULT '',
          alasan      text NOT NULL,
          sebelum     date NOT NULL,
          mendesak    text NOT NULL DEFAULT '',
          stok        boolean NOT NULL DEFAULT false,
          karyawan_id uuid,
          bagian      text NOT NULL DEFAULT '',
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          status      text NOT NULL DEFAULT 'diajukan',
          beli_id     uuid REFERENCES umum_beli (id),
          nilai       numeric(18,2),
          ket         text NOT NULL DEFAULT '',
          serah_nama  text,
          serah_pada  timestamptz,
          tutup_nama  text,
          tutup_pada  timestamptz,
          CONSTRAINT umum_minta_isi CHECK (nomor ~ '^PB-[0-9]{4}-[0-9]{3,}$' AND jenis IN ('barang', 'aset', 'jasa', 'lain') AND btrim(nama) <> '' AND jumlah > 0 AND btrim(alasan) <> '' AND status IN ('diajukan', 'dibeli', 'diserahkan', 'selesai', 'ditolak', 'batal')
              AND (status <> 'dibeli' OR beli_id IS NOT NULL) AND (status IN ('selesai', 'ditolak', 'batal')) = (tutup_pada IS NOT NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(ket) <> '') AND (barang_id IS NULL OR jenis = 'barang') AND (rusak_id IS NULL OR jenis = 'jasa') AND (nilai IS NULL OR nilai > 0))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_minta_nomor ON umum_minta (nomor);
      CREATE INDEX IF NOT EXISTS idx_umum_minta_status ON umum_minta (status, pada);
      CREATE INDEX IF NOT EXISTS idx_umum_minta_beli ON umum_minta (beli_id) WHERE beli_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_umum_minta_oleh ON umum_minta (oleh_id, pada);

      -- Keluar masuk barang kantor. Sisanya = jumlah semua baris barang itu.
      CREATE TABLE IF NOT EXISTS umum_gerak (
          id          uuid PRIMARY KEY,
          urut        bigserial NOT NULL,
          barang_id   uuid NOT NULL REFERENCES umum_barang (id),
          jenis       text NOT NULL,
          jumlah      numeric(14,2) NOT NULL,
          harga       numeric(18,2),
          karyawan_id uuid,
          bagian      text NOT NULL DEFAULT '',
          minta_id    uuid REFERENCES umum_minta (id),
          rusak_id    uuid REFERENCES umum_rusak (id),
          ket         text NOT NULL DEFAULT '',
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          CONSTRAINT umum_gerak_isi CHECK (jenis IN ('masuk', 'keluar', 'kembali', 'hitung') AND (jenis NOT IN ('masuk', 'kembali') OR jumlah > 0) AND (jenis <> 'keluar' OR jumlah < 0) AND (harga IS NULL OR harga >= 0) AND (jenis <> 'hitung' OR jumlah = 0 OR btrim(ket) <> ''))
      );
      CREATE INDEX IF NOT EXISTS idx_umum_gerak_barang ON umum_gerak (barang_id, pada);
      CREATE INDEX IF NOT EXISTS idx_umum_gerak_rusak ON umum_gerak (rusak_id) WHERE rusak_id IS NOT NULL;

      -- Catatan kendaraan: pemeriksaan harian, BBM, biaya lain, dan kejadian (Q514-Q522).
      CREATE TABLE IF NOT EXISTS umum_kendaraan (
          id           uuid PRIMARY KEY,
          urut         bigserial NOT NULL,
          aset_id      uuid NOT NULL REFERENCES umum_aset (id),
          jenis        text NOT NULL,
          tanggal      date NOT NULL,
          km           integer,
          layak        boolean,
          cek          jsonb,
          liter        numeric(8,2),
          harga        numeric(12,2),
          nilai        numeric(18,2),
          nota_no      text NOT NULL DEFAULT '',
          biaya        text NOT NULL DEFAULT '',
          ket          text NOT NULL DEFAULT '',
          foto_id      uuid REFERENCES umum_berkas (id),
          perjalanan_id bigint REFERENCES kirim_perjalanan (id),
          karyawan_id  uuid,
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          selesai_ket  text NOT NULL DEFAULT '',
          selesai_nama text,
          selesai_pada timestamptz,
          batal_ket    text NOT NULL DEFAULT '',
          batal_nama   text,
          batal_pada   timestamptz,
          CONSTRAINT umum_kendaraan_isi CHECK ((batal_pada IS NULL OR btrim(batal_ket) <> '') AND jenis IN ('cek', 'bbm', 'biaya', 'kejadian') AND (km IS NULL OR km >= 0) AND (jenis <> 'cek' OR (layak IS NOT NULL AND cek IS NOT NULL)) AND (jenis = 'cek' OR layak IS NULL)
              AND (jenis <> 'bbm' OR (km IS NOT NULL AND liter > 0 AND harga > 0 AND nilai > 0)) AND (jenis <> 'biaya' OR (nilai > 0 AND btrim(biaya) <> '')) AND (jenis <> 'kejadian' OR btrim(ket) <> '') AND (selesai_pada IS NULL OR (jenis = 'kejadian' AND btrim(selesai_ket) <> '')))
      );
      CREATE INDEX IF NOT EXISTS idx_umum_kendaraan_aset ON umum_kendaraan (aset_id, tanggal);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_kendaraan_nota ON umum_kendaraan (upper(nota_no), tanggal, nilai) WHERE nota_no <> '' AND batal_pada IS NULL;

      -- Penggantian uang pribadi (Q476). Tidak masuk gaji. Dibayar Finance di luar aplikasi, nomor buktinya dicatat.
      CREATE TABLE IF NOT EXISTS umum_ganti (
          id          uuid PRIMARY KEY,
          minta_id    uuid REFERENCES umum_minta (id),
          catat_id    uuid REFERENCES umum_kendaraan (id),
          karyawan_id uuid NOT NULL,
          tanggal     date NOT NULL,
          nota_no     text NOT NULL,
          nilai       numeric(18,2) NOT NULL,
          nota_id     uuid NOT NULL REFERENCES umum_berkas (id),
          ket         text NOT NULL DEFAULT '',
          status      text NOT NULL DEFAULT 'diajukan',
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          bukti_no    text NOT NULL DEFAULT '',
          putus_ket   text NOT NULL DEFAULT '',
          putus_nama  text,
          putus_pada  timestamptz,
          CONSTRAINT umum_ganti_isi CHECK (num_nonnulls(minta_id, catat_id) = 1 AND nilai > 0 AND btrim(nota_no) <> '' AND status IN ('diajukan', 'dibayar', 'ditolak') AND (status = 'diajukan') = (putus_pada IS NULL) AND (status <> 'dibayar' OR btrim(bukti_no) <> '') AND (status <> 'ditolak' OR btrim(putus_ket) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_ganti_nota ON umum_ganti (upper(nota_no), tanggal, nilai) WHERE status <> 'ditolak';

      -- Aset dijual, dihibahkan, dibuang, dikembalikan, atau dinyatakan hilang (Q501, Q509).
      CREATE TABLE IF NOT EXISTS umum_lepas (
          id          uuid PRIMARY KEY,
          aset_id     uuid NOT NULL REFERENCES umum_aset (id),
          cara        text NOT NULL,
          alasan      text NOT NULL,
          taksiran    numeric(18,2),
          foto_id     uuid REFERENCES umum_berkas (id),
          status      text NOT NULL DEFAULT 'menunggu',
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          putus_id    text,
          putus_nama  text,
          putus_pada  timestamptz,
          putus_ket   text NOT NULL DEFAULT '',
          nilai       numeric(18,2),
          dokumen     text NOT NULL DEFAULT '',
          selesai_nama text,
          selesai_pada timestamptz,
          CONSTRAINT umum_lepas_isi CHECK (cara IN ('jual', 'hibah', 'buang', 'hilang', 'kembali') AND btrim(alasan) <> '' AND status IN ('menunggu', 'disetujui', 'selesai', 'ditolak', 'batal') AND (status = 'menunggu') = (putus_pada IS NULL) AND (status = 'selesai') = (selesai_pada IS NOT NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(putus_ket) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_lepas_jalan ON umum_lepas (aset_id) WHERE status IN ('menunggu', 'disetujui');

      -- Hitung aset (Q500). Daftar yang harus dihitung dibekukan saat dibuka.
      CREATE TABLE IF NOT EXISTS umum_hitung (
          id           uuid PRIMARY KEY,
          judul        text NOT NULL,
          lokasi       text NOT NULL DEFAULT '',
          temuan       jsonb NOT NULL DEFAULT '[]',
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          ditutup_nama text,
          ditutup_pada timestamptz,
          CONSTRAINT umum_hitung_isi CHECK (btrim(judul) <> '' AND jsonb_typeof(temuan) = 'array')
      );
      CREATE TABLE IF NOT EXISTS umum_hitung_aset (
          hitung_id uuid NOT NULL REFERENCES umum_hitung (id),
          aset_id   uuid NOT NULL REFERENCES umum_aset (id),
          lokasi    text NOT NULL DEFAULT '',
          pegang_id uuid,
          hasil     text,
          ket       text NOT NULL DEFAULT '',
          oleh_nama text,
          pada      timestamptz,
          PRIMARY KEY (hitung_id, aset_id),
          CONSTRAINT umum_hitung_aset_isi CHECK ((hasil IS NULL OR hasil IN ('ada', 'pindah', 'orang', 'seri', 'rusak', 'tiada')) AND (hasil IS NULL) = (pada IS NULL) AND (hasil IS NULL OR hasil = 'ada' OR btrim(ket) <> ''))
      );

      CREATE TABLE IF NOT EXISTS umum_jejak (
          id        uuid PRIMARY KEY,
          urut      bigserial NOT NULL,
          ref_id    uuid NOT NULL,
          ket       text NOT NULL,
          isi       jsonb,
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_umum_jejak_ref ON umum_jejak (ref_id, urut);

      DO $umum$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT ON umum_berkas, umum_barang, umum_aset, umum_pegang, umum_rusak, umum_beli, umum_minta, umum_gerak, umum_kendaraan, umum_ganti, umum_lepas, umum_hitung, umum_hitung_aset, umum_jejak TO accapi_app;
          GRANT UPDATE ON umum_barang, umum_aset, umum_pegang, umum_rusak, umum_beli, umum_minta, umum_kendaraan, umum_ganti, umum_lepas, umum_hitung, umum_hitung_aset TO accapi_app;
          GRANT USAGE, SELECT ON SEQUENCE umum_pegang_urut_seq, umum_gerak_urut_seq, umum_kendaraan_urut_seq, umum_jejak_urut_seq TO accapi_app;
          REVOKE DELETE, TRUNCATE ON umum_berkas, umum_barang, umum_aset, umum_pegang, umum_rusak, umum_beli, umum_minta, umum_gerak, umum_kendaraan, umum_ganti, umum_lepas, umum_hitung, umum_hitung_aset, umum_jejak FROM accapi_app;
          REVOKE UPDATE ON umum_berkas, umum_gerak, umum_jejak FROM accapi_app;
        END IF;
      END $umum$;
      RESET lock_timeout;
    `,
  },
  {
    // 0088: pemasok, dokumen, ruangan, pemesanan, pemeriksaan rutin, biaya rutin (Q478-Q491, Q521, Q535-Q543, Q734-Q742). Kembaran db/migrations/0088_pemasok_dokumen_ruangan.sql.
    nama: "pemasok dan dokumen",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'umum_rutin_isi'`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS dokumen_berkas (
          id        uuid PRIMARY KEY,
          nama      text NOT NULL,
          tipe      text NOT NULL,
          ukuran    integer NOT NULL,
          sidik     text NOT NULL,
          isi       bytea NOT NULL,
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT dokumen_berkas_isi CHECK (ukuran > 0 AND sidik ~ '^[0-9a-f]{64}$')
      );
      CREATE INDEX IF NOT EXISTS idx_dokumen_berkas_sidik ON dokumen_berkas (sidik);

      CREATE TABLE IF NOT EXISTS pemasok (
          id          uuid PRIMARY KEY,
          kode        text NOT NULL,
          nama        text NOT NULL,
          bentuk      text NOT NULL DEFAULT 'badan',
          kelompok    text NOT NULL DEFAULT 'lain',
          npwp        text NOT NULL DEFAULT '',
          alamat      text NOT NULL DEFAULT '',
          kontak      text NOT NULL DEFAULT '',
          telepon     text NOT NULL DEFAULT '',
          email       text NOT NULL DEFAULT '',
          ket         text NOT NULL DEFAULT '',
          status      text NOT NULL DEFAULT 'aktif',
          status_ket  text NOT NULL DEFAULT '',
          syarat      jsonb NOT NULL DEFAULT '[]'::jsonb,
          sah_nama    text,
          sah_pada    timestamptz,
          gabung_ke   uuid REFERENCES pemasok(id),
          dibuat_nama text NOT NULL,
          dibuat_pada timestamptz NOT NULL,
          diubah_nama text NOT NULL,
          diubah_pada timestamptz NOT NULL,
          CONSTRAINT pemasok_isi CHECK (kode ~ '^PM-[0-9]{4,}$' AND btrim(nama) <> '' AND bentuk IN ('badan', 'orang') AND kelompok IN ('principal', 'barang', 'jasa', 'sewa', 'ekspedisi', 'lain')
              AND status IN ('aktif', 'evaluasi', 'terbatas', 'tahan', 'mati') AND (status = 'aktif' OR btrim(status_ket) <> '') AND (sah_nama IS NULL) = (sah_pada IS NULL) AND gabung_ke IS DISTINCT FROM id AND jsonb_typeof(syarat) = 'array')
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_pemasok_kode ON pemasok (kode);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_pemasok_nama ON pemasok (upper(nama)) WHERE gabung_ke IS NULL;

      CREATE TABLE IF NOT EXISTS pemasok_accurate (
          id          bigint PRIMARY KEY,
          no          text NOT NULL,
          nama        text NOT NULL,
          kategori    text NOT NULL DEFAULT '',
          cabang      text NOT NULL DEFAULT '',
          npwp        text NOT NULL DEFAULT '',
          alamat      text NOT NULL DEFAULT '',
          telepon     text NOT NULL DEFAULT '',
          hari_bayar  integer,
          berhenti    boolean NOT NULL DEFAULT false,
          bank        jsonb NOT NULL DEFAULT '[]'::jsonb,
          hilang      boolean NOT NULL DEFAULT false,
          diubah      text NOT NULL DEFAULT '',
          dibaca_pada timestamptz NOT NULL,
          pemasok_id  uuid NOT NULL REFERENCES pemasok(id)
      );
      CREATE INDEX IF NOT EXISTS idx_pemasok_accurate ON pemasok_accurate (pemasok_id);
      CREATE INDEX IF NOT EXISTS idx_pemasok_accurate_nama ON pemasok_accurate (nama);

      CREATE TABLE IF NOT EXISTS pemasok_usul (
          id          uuid PRIMARY KEY,
          pemasok_id  uuid NOT NULL REFERENCES pemasok(id),
          jenis       text NOT NULL,
          isi         jsonb NOT NULL,
          alasan      text NOT NULL,
          berkas_id   uuid REFERENCES dokumen_berkas(id),
          status      text NOT NULL DEFAULT 'menunggu',
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          putus_id    text,
          putus_nama  text,
          putus_pada  timestamptz,
          putus_ket   text NOT NULL DEFAULT '',
          CONSTRAINT pemasok_usul_isi CHECK (jenis IN ('periksa', 'rekening', 'gabung') AND status IN ('menunggu', 'sah', 'ditolak', 'batal') AND (status = 'menunggu') = (putus_pada IS NULL) AND (status NOT IN ('ditolak', 'batal') OR btrim(putus_ket) <> '') AND (status <> 'sah' OR putus_id <> oleh_id))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_pemasok_usul_jalan ON pemasok_usul (pemasok_id, jenis) WHERE status = 'menunggu';

      CREATE TABLE IF NOT EXISTS pemasok_rekening (
          id          uuid PRIMARY KEY,
          pemasok_id  uuid NOT NULL REFERENCES pemasok(id),
          bank        text NOT NULL,
          nomor       text NOT NULL,
          atas_nama   text NOT NULL,
          mulai       date NOT NULL,
          selesai     date,
          usul_id     uuid NOT NULL REFERENCES pemasok_usul(id),
          CONSTRAINT pemasok_rekening_isi CHECK (btrim(bank) <> '' AND nomor ~ '^[0-9]{5,30}$' AND btrim(atas_nama) <> '' AND (selesai IS NULL OR selesai >= mulai))
      );
      CREATE INDEX IF NOT EXISTS idx_pemasok_rekening ON pemasok_rekening (pemasok_id);

      CREATE TABLE IF NOT EXISTS dokumen (
          id          uuid PRIMARY KEY,
          rangkai     uuid NOT NULL,
          versi       integer NOT NULL DEFAULT 1,
          nomor       text NOT NULL,
          jenis       text NOT NULL,
          judul       text NOT NULL,
          nomor_asli  text NOT NULL DEFAULT '',
          dari        text NOT NULL DEFAULT '',
          untuk       text NOT NULL DEFAULT '',
          tanggal     date NOT NULL,
          mulai       date,
          sampai      date,
          tanpa_batas boolean NOT NULL DEFAULT false,
          bagian      text NOT NULL DEFAULT '',
          pic_id      uuid,
          rahasia     boolean NOT NULL DEFAULT false,
          nilai       numeric(18, 2),
          ringkas     jsonb NOT NULL DEFAULT '{}'::jsonb,
          evaluasi    date,
          ket         text NOT NULL DEFAULT '',
          pemasok_id  uuid REFERENCES pemasok(id),
          aset_id     uuid REFERENCES umum_aset(id),
          simpan_di   text NOT NULL DEFAULT '',
          pinjam_id   uuid,
          pinjam_pada timestamptz,
          pinjam_ket  text NOT NULL DEFAULT '',
          berkas_id   uuid REFERENCES dokumen_berkas(id),
          status      text NOT NULL DEFAULT 'diterima',
          status_ket  text NOT NULL DEFAULT '',
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          diubah_nama text NOT NULL,
          diubah_pada timestamptz NOT NULL,
          putus_id    text,
          putus_nama  text,
          putus_pada  timestamptz,
          CONSTRAINT dokumen_isi CHECK (nomor ~ '^DK-[0-9]{4}-[0-9]{3,}$' AND versi > 0 AND btrim(judul) <> '' AND jenis IN ('kontrak', 'izin', 'kendaraan', 'asuransi', 'langganan', 'masuk', 'keluar', 'kebijakan', 'lain') AND (sampai IS NULL OR mulai IS NULL OR sampai >= mulai) AND NOT (tanpa_batas AND sampai IS NOT NULL) AND (nilai IS NULL OR nilai >= 0)
              AND status IN ('diterima', 'berlaku', 'diganti', 'berakhir', 'ditolak', 'batal') AND (status NOT IN ('ditolak', 'batal', 'berakhir') OR btrim(status_ket) <> '') AND (pinjam_id IS NULL) = (pinjam_pada IS NULL) AND jsonb_typeof(ringkas) = 'object')
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_versi ON dokumen (rangkai, versi);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_berlaku ON dokumen (rangkai) WHERE status = 'berlaku';
      CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_tunggu ON dokumen (rangkai) WHERE status = 'diterima';
      CREATE INDEX IF NOT EXISTS idx_dokumen_sampai ON dokumen (sampai) WHERE status = 'berlaku';

      ALTER TABLE umum_aset ADD COLUMN IF NOT EXISTS bisa_dipesan boolean NOT NULL DEFAULT false;
      CREATE TABLE IF NOT EXISTS umum_ruang (
          id          uuid PRIMARY KEY,
          nama        text NOT NULL,
          kapasitas   integer,
          pic_id      uuid,
          bisa_dipesan boolean NOT NULL DEFAULT false,
          ket         text NOT NULL DEFAULT '',
          aktif       boolean NOT NULL DEFAULT true,
          diubah_nama text NOT NULL,
          diubah_pada timestamptz NOT NULL,
          CONSTRAINT umum_ruang_isi CHECK (btrim(nama) <> '' AND (kapasitas IS NULL OR kapasitas > 0))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_ruang_nama ON umum_ruang (upper(nama)) WHERE aktif;

      CREATE TABLE IF NOT EXISTS umum_pesan (
          id          uuid PRIMARY KEY,
          ruang_id    uuid REFERENCES umum_ruang(id),
          aset_id     uuid REFERENCES umum_aset(id),
          mulai       timestamptz NOT NULL,
          selesai     timestamptz NOT NULL,
          keperluan   text NOT NULL,
          karyawan_id uuid NOT NULL,
          oleh_id     text NOT NULL,
          oleh_nama   text NOT NULL,
          pada        timestamptz NOT NULL,
          status      text NOT NULL DEFAULT 'dipesan',
          tutup_ket   text NOT NULL DEFAULT '',
          tutup_nama  text,
          tutup_pada  timestamptz,
          CONSTRAINT umum_pesan_isi CHECK (num_nonnulls(ruang_id, aset_id) = 1 AND selesai > mulai AND btrim(keperluan) <> '' AND status IN ('dipesan', 'batal', 'kembali') AND (status = 'dipesan') = (tutup_pada IS NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_umum_pesan_ruang ON umum_pesan (ruang_id, mulai) WHERE status = 'dipesan';
      CREATE INDEX IF NOT EXISTS idx_umum_pesan_aset ON umum_pesan (aset_id, mulai) WHERE status = 'dipesan';

      CREATE TABLE IF NOT EXISTS umum_cek (
          id          uuid PRIMARY KEY,
          nama        text NOT NULL,
          lokasi      text NOT NULL,
          butir       jsonb NOT NULL,
          tiap        integer NOT NULL,
          mulai       date NOT NULL,
          pic_id      uuid,
          aktif       boolean NOT NULL DEFAULT true,
          diubah_nama text NOT NULL,
          diubah_pada timestamptz NOT NULL,
          CONSTRAINT umum_cek_isi_sah CHECK (btrim(nama) <> '' AND btrim(lokasi) <> '' AND jsonb_typeof(butir) = 'array' AND jsonb_array_length(butir) BETWEEN 1 AND 40 AND tiap BETWEEN 1 AND 365)
      );
      CREATE TABLE IF NOT EXISTS umum_cek_isi (
          id        uuid PRIMARY KEY,
          cek_id    uuid NOT NULL REFERENCES umum_cek(id),
          tanggal   date NOT NULL,
          hasil     jsonb NOT NULL,
          foto_id   uuid REFERENCES umum_berkas(id),
          rusak_id  uuid REFERENCES umum_rusak(id),
          ket       text NOT NULL DEFAULT '',
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT umum_cek_isi_hasil CHECK (jsonb_typeof(hasil) = 'array')
      );
      CREATE INDEX IF NOT EXISTS idx_umum_cek_isi ON umum_cek_isi (cek_id, tanggal);

      CREATE TABLE IF NOT EXISTS umum_rutin (
          id          uuid PRIMARY KEY,
          nama        text NOT NULL,
          kelompok    text NOT NULL,
          pemasok_id  uuid REFERENCES pemasok(id),
          dokumen_id  uuid REFERENCES dokumen(id),
          tiap        integer NOT NULL DEFAULT 1,
          tanggal     integer NOT NULL,
          mulai       date NOT NULL,
          sampai      date,
          perkiraan   numeric(18, 2),
          akun        text NOT NULL DEFAULT '',
          kata        text NOT NULL DEFAULT '',
          satuan      text NOT NULL DEFAULT '',
          pic_id      uuid,
          ket         text NOT NULL DEFAULT '',
          aktif       boolean NOT NULL DEFAULT true,
          diubah_nama text NOT NULL,
          diubah_pada timestamptz NOT NULL,
          CONSTRAINT umum_rutin_sah CHECK (btrim(nama) <> '' AND kelompok IN ('listrik', 'komunikasi', 'fasilitas', 'sewa', 'langganan', 'perawatan', 'administrasi') AND tiap IN (1, 2, 3, 6, 12) AND tanggal BETWEEN 1 AND 31 AND (sampai IS NULL OR sampai >= mulai) AND (perkiraan IS NULL OR perkiraan > 0) AND (kata = '' OR akun <> ''))
      );
      CREATE TABLE IF NOT EXISTS umum_rutin_isi (
          id        uuid PRIMARY KEY,
          rutin_id  uuid NOT NULL REFERENCES umum_rutin(id),
          bulan     text NOT NULL,
          nilai     numeric(18, 2),
          pakai     numeric(18, 2),
          bukti     text NOT NULL DEFAULT '',
          foto_id   uuid REFERENCES umum_berkas(id),
          ket       text NOT NULL DEFAULT '',
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          CONSTRAINT umum_rutin_isi_sah CHECK (bulan ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND num_nonnulls(nilai, pakai) > 0 AND (nilai IS NULL OR nilai > 0) AND (pakai IS NULL OR pakai >= 0) AND (nilai IS NULL OR btrim(bukti) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_umum_rutin_isi ON umum_rutin_isi (rutin_id, bulan);

      DO $pemasok$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT ON dokumen_berkas, pemasok, pemasok_accurate, pemasok_usul, pemasok_rekening, dokumen, umum_ruang, umum_pesan, umum_cek, umum_cek_isi, umum_rutin, umum_rutin_isi TO accapi_app;
          GRANT UPDATE ON pemasok, pemasok_accurate, pemasok_usul, pemasok_rekening, dokumen, umum_ruang, umum_pesan, umum_cek, umum_rutin, umum_rutin_isi TO accapi_app;
          REVOKE DELETE, TRUNCATE ON dokumen_berkas, pemasok, pemasok_accurate, pemasok_usul, pemasok_rekening, dokumen, umum_ruang, umum_pesan, umum_cek, umum_cek_isi, umum_rutin, umum_rutin_isi FROM accapi_app;
          REVOKE UPDATE ON dokumen_berkas, umum_cek_isi FROM accapi_app;
        END IF;
      END $pemasok$;
      RESET lock_timeout;
    `,
  },
  {
    // 0089: pusat persetujuan, pengganti, dan rapat (Q743-Q773, Q794-Q803, Q1136). Kembaran db/migrations/0089_persetujuan_rapat.sql.
    nama: "persetujuan dan rapat",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'rapat_keputusan'`,
    sql: `
      SET lock_timeout = '5s';
      CREATE TABLE IF NOT EXISTS persetujuan_wakil (
          id         uuid PRIMARY KEY,
          dari_id    text NOT NULL,
          dari_nama  text NOT NULL,
          ke_id      text NOT NULL,
          ke_nama    text NOT NULL,
          jenis      jsonb NOT NULL,
          batas      numeric(18, 2),
          mulai      date NOT NULL,
          sampai     date NOT NULL,
          alasan     text NOT NULL,
          pada       timestamptz NOT NULL,
          cabut_nama text,
          cabut_pada timestamptz,
          CONSTRAINT persetujuan_wakil_sah CHECK (dari_id <> ke_id AND jsonb_typeof(jenis) = 'array' AND jsonb_array_length(jenis) > 0 AND (batas IS NULL OR batas > 0) AND sampai >= mulai AND sampai - mulai <= 29 AND btrim(alasan) <> '' AND (cabut_nama IS NULL) = (cabut_pada IS NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_persetujuan_wakil_ke ON persetujuan_wakil (ke_id, sampai);
      CREATE INDEX IF NOT EXISTS idx_persetujuan_wakil_dari ON persetujuan_wakil (dari_id, sampai);

      CREATE TABLE IF NOT EXISTS persetujuan_putus (
          id              uuid PRIMARY KEY,
          jenis           text NOT NULL,
          objek_id        text NOT NULL,
          judul           text NOT NULL,
          nilai           numeric(18, 2),
          isi             jsonb NOT NULL,
          sidik           text NOT NULL,
          putusan         text NOT NULL,
          alasan          text NOT NULL DEFAULT '',
          izin            text NOT NULL,
          jabatan         text NOT NULL DEFAULT '',
          oleh_id         text NOT NULL,
          oleh_nama       text NOT NULL,
          wakil_id        uuid REFERENCES persetujuan_wakil(id),
          wakil_dari_id   text,
          wakil_dari_nama text,
          pada            timestamptz NOT NULL,
          hasil           text NOT NULL DEFAULT 'mulai',
          pesan           text NOT NULL DEFAULT '',
          CONSTRAINT persetujuan_putus_sah CHECK (putusan IN ('setuju', 'tolak') AND (putusan = 'setuju' OR btrim(alasan) <> '') AND hasil IN ('mulai', 'selesai', 'gagal') AND sidik ~ '^[0-9a-f]{64}$' AND (wakil_id IS NULL) = (wakil_dari_id IS NULL) AND (wakil_dari_id IS NULL OR wakil_dari_id <> oleh_id))
      );
      CREATE INDEX IF NOT EXISTS idx_persetujuan_putus_oleh ON persetujuan_putus (oleh_id, pada);
      CREATE INDEX IF NOT EXISTS idx_persetujuan_putus_objek ON persetujuan_putus (jenis, objek_id);

      CREATE TABLE IF NOT EXISTS persetujuan_tanya (
          id           uuid PRIMARY KEY,
          jenis        text NOT NULL,
          objek_id     text NOT NULL,
          judul        text NOT NULL,
          isi          text NOT NULL,
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          kepada_id    text NOT NULL,
          kepada_nama  text NOT NULL,
          jawab        text NOT NULL DEFAULT '',
          jawab_pada   timestamptz,
          CONSTRAINT persetujuan_tanya_sah CHECK (btrim(isi) <> '' AND oleh_id <> kepada_id AND (btrim(jawab) = '') = (jawab_pada IS NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_persetujuan_tanya_objek ON persetujuan_tanya (jenis, objek_id);
      CREATE INDEX IF NOT EXISTS idx_persetujuan_tanya_kepada ON persetujuan_tanya (kepada_id, jawab_pada);

      CREATE TABLE IF NOT EXISTS rapat (
          id           uuid PRIMARY KEY,
          nomor        text NOT NULL,
          jenis        text NOT NULL,
          judul        text NOT NULL,
          principal    text NOT NULL DEFAULT '',
          mulai        timestamptz NOT NULL,
          menit        integer NOT NULL,
          tempat       text NOT NULL DEFAULT '',
          pesan_id     uuid REFERENCES umum_pesan(id),
          ketua_id     text NOT NULL,
          ketua_nama   text NOT NULL,
          notulis_id   text NOT NULL,
          notulis_nama text NOT NULL,
          peserta      jsonb NOT NULL DEFAULT '[]',
          tamu         text NOT NULL DEFAULT '',
          agenda       jsonb NOT NULL DEFAULT '[]',
          notulen      jsonb NOT NULL DEFAULT '{}',
          status       text NOT NULL DEFAULT 'jadwal',
          status_ket   text NOT NULL DEFAULT '',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          diubah_nama  text NOT NULL,
          diubah_pada  timestamptz NOT NULL,
          terbit_nama  text,
          terbit_pada  timestamptz,
          CONSTRAINT rapat_sah CHECK (nomor ~ '^RP-[0-9]{4}-[0-9]{3,}$' AND jenis IN ('harian', 'mingguan', 'bulanan', 'principal', 'sales', 'direksi', 'masalah') AND btrim(judul) <> '' AND menit BETWEEN 5 AND 720 AND jsonb_typeof(peserta) = 'array' AND jsonb_typeof(agenda) = 'array' AND jsonb_typeof(notulen) = 'object' AND status IN ('jadwal', 'terbit', 'batal') AND (status = 'terbit') = (terbit_pada IS NOT NULL) AND (status <> 'batal' OR btrim(status_ket) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_rapat_nomor ON rapat (nomor);
      CREATE INDEX IF NOT EXISTS idx_rapat_mulai ON rapat (mulai);

      CREATE TABLE IF NOT EXISTS rapat_keputusan (
          id           uuid PRIMARY KEY,
          rapat_id     uuid NOT NULL REFERENCES rapat(id),
          urut         integer NOT NULL,
          isi          text NOT NULL,
          pic_id       text NOT NULL,
          pic_nama     text NOT NULL,
          batas        date NOT NULL,
          ukuran       text NOT NULL DEFAULT '',
          dukungan     text NOT NULL DEFAULT '',
          evaluasi     date,
          status       text NOT NULL DEFAULT 'jalan',
          hasil        text NOT NULL DEFAULT '',
          lapor_pada   timestamptz,
          periksa_id   text,
          periksa_nama text,
          periksa_pada timestamptz,
          periksa_ket  text NOT NULL DEFAULT '',
          dampak       text NOT NULL DEFAULT '',
          dampak_nama  text,
          dampak_pada  timestamptz,
          CONSTRAINT rapat_keputusan_sah CHECK (btrim(isi) <> '' AND status IN ('jalan', 'lapor', 'selesai', 'batal') AND (status <> 'lapor' OR btrim(hasil) <> '') AND (status NOT IN ('selesai', 'batal') OR periksa_pada IS NOT NULL) AND (status <> 'batal' OR btrim(periksa_ket) <> '') AND (dampak = '') = (dampak_pada IS NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_rapat_keputusan ON rapat_keputusan (rapat_id, urut);
      CREATE INDEX IF NOT EXISTS idx_rapat_keputusan_pic ON rapat_keputusan (pic_id, status);

      DO $persetujuan$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT ON persetujuan_wakil, persetujuan_putus, persetujuan_tanya, rapat, rapat_keputusan TO accapi_app;
          REVOKE UPDATE, DELETE, TRUNCATE ON persetujuan_wakil, persetujuan_putus, persetujuan_tanya, rapat, rapat_keputusan FROM accapi_app;
          GRANT UPDATE (cabut_nama, cabut_pada) ON persetujuan_wakil TO accapi_app;
          GRANT UPDATE (hasil, pesan) ON persetujuan_putus TO accapi_app;
          GRANT UPDATE (jawab, jawab_pada) ON persetujuan_tanya TO accapi_app;
          GRANT UPDATE ON rapat, rapat_keputusan TO accapi_app;
        END IF;
      END $persetujuan$;
      RESET lock_timeout;
    `,
  },
  {
    // 0090: pekerjaan otomatis dan usulan perbaikan (Q834-Q843, Q854-Q863). Kembaran db/migrations/0090_otomatis_perbaikan.sql.
    nama: "pekerjaan otomatis dan usulan perbaikan",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'perbaikan'`,
    sql: `
      SET lock_timeout = '5s';

      CREATE TABLE IF NOT EXISTS otomatis_hari (
          kode          text NOT NULL,
          tanggal       date NOT NULL,
          berhasil      integer NOT NULL DEFAULT 0,
          gagal         integer NOT NULL DEFAULT 0,
          dijeda        integer NOT NULL DEFAULT 0,
          berhasil_pada timestamptz,
          gagal_pada    timestamptz,
          dijeda_pada   timestamptz,
          mati          boolean NOT NULL DEFAULT false,
          sebab         text NOT NULL DEFAULT '',
          lama_ms       integer NOT NULL DEFAULT 0,
          PRIMARY KEY (kode, tanggal),
          CONSTRAINT otomatis_hari_sah CHECK (berhasil >= 0 AND gagal >= 0 AND dijeda >= 0 AND lama_ms >= 0 AND length(sebab) <= 300)
      );

      CREATE TABLE IF NOT EXISTS otomatis_atur (
          kode         text PRIMARY KEY,
          pemilik_id   text,
          pemilik_nama text,
          pic_id       text,
          pic_nama     text,
          jeda_sejak   timestamptz,
          jeda_sampai  date,
          jeda_alasan  text NOT NULL DEFAULT '',
          jeda_nama    text,
          diubah_nama  text NOT NULL,
          diubah_pada  timestamptz NOT NULL,
          CONSTRAINT otomatis_atur_sah CHECK ((pemilik_id IS NULL) = (pemilik_nama IS NULL) AND (pic_id IS NULL) = (pic_nama IS NULL) AND (jeda_sejak IS NULL) = (jeda_sampai IS NULL) AND (jeda_sejak IS NULL) = (jeda_nama IS NULL) AND (jeda_sejak IS NULL) = (jeda_alasan = ''))
      );

      CREATE TABLE IF NOT EXISTS perbaikan (
          id             uuid PRIMARY KEY,
          nomor          text NOT NULL,
          menu           text NOT NULL,
          judul          text NOT NULL,
          masalah        text NOT NULL,
          usulan         text NOT NULL DEFAULT '',
          kali           integer NOT NULL,
          per            text NOT NULL,
          menit          numeric(6,1) NOT NULL,
          pengusul_id    text NOT NULL,
          pengusul_nama  text NOT NULL,
          diajukan_pada  timestamptz NOT NULL,
          status         text NOT NULL DEFAULT 'usul',
          gabung_ke      uuid REFERENCES perbaikan(id),
          pic_id         text,
          pic_nama       text,
          batas          date,
          jawaban        text NOT NULL DEFAULT '',
          diputus_nama   text,
          diputus_pada   timestamptz,
          terap_ket      text NOT NULL DEFAULT '',
          diterapkan_pada timestamptz,
          widget         jsonb NOT NULL DEFAULT '{}',
          ukur           jsonb,
          hasil          text,
          hasil_ket      text NOT NULL DEFAULT '',
          hemat_uang     numeric(18,2),
          hemat_dasar    text NOT NULL DEFAULT '',
          dinilai_nama   text,
          dinilai_pada   timestamptz,
          versi          integer NOT NULL DEFAULT 1,
          CONSTRAINT perbaikan_sah CHECK (
              btrim(judul) <> '' AND btrim(masalah) <> '' AND kali > 0 AND menit > 0 AND per IN ('hari', 'minggu', 'bulan')
              AND status IN ('usul', 'jalan', 'terap', 'selesai', 'tolak', 'gabung', 'batal')
              AND (status IN ('usul', 'batal') OR (btrim(jawaban) <> '' AND diputus_pada IS NOT NULL))
              AND (status = 'gabung') = (gabung_ke IS NOT NULL) AND gabung_ke IS DISTINCT FROM id
              AND (status NOT IN ('jalan', 'terap', 'selesai') OR (pic_id IS NOT NULL AND pic_nama IS NOT NULL AND batas IS NOT NULL AND ukur IS NOT NULL))
              AND (status NOT IN ('terap', 'selesai') OR diterapkan_pada IS NOT NULL)
              AND (status = 'selesai') = (hasil IS NOT NULL) AND (hasil IS NULL OR (hasil IN ('terbukti', 'ulang', 'kurang') AND btrim(hasil_ket) <> '' AND dinilai_pada IS NOT NULL))
              AND (hemat_uang IS NULL OR (hemat_uang > 0 AND btrim(hemat_dasar) <> '')))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_perbaikan_nomor ON perbaikan (nomor);
      CREATE INDEX IF NOT EXISTS idx_perbaikan_status ON perbaikan (status, diajukan_pada);
      CREATE INDEX IF NOT EXISTS idx_perbaikan_pengusul ON perbaikan (pengusul_id);
      CREATE INDEX IF NOT EXISTS idx_perbaikan_gabung ON perbaikan (gabung_ke) WHERE gabung_ke IS NOT NULL;

      DO $perbaikan$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE ON otomatis_hari, otomatis_atur, perbaikan TO accapi_app;
          REVOKE DELETE, TRUNCATE ON otomatis_hari, otomatis_atur, perbaikan FROM accapi_app;
        END IF;
      END $perbaikan$;
      RESET lock_timeout;
    `,
  },
  {
    // 0091: pusat aturan (Q824-Q833, Q845-Q852). Kembaran db/migrations/0091_pusat_aturan.sql.
    nama: "pusat aturan",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'aturan_kena'`,
    sql: `
      SET lock_timeout = '5s';

      CREATE TABLE IF NOT EXISTS aturan (
          id            uuid PRIMARY KEY,
          kode          uuid NOT NULL,
          ke            integer NOT NULL,
          nomor         text NOT NULL,
          nama          text NOT NULL,
          kelompok      text NOT NULL,
          objek         text NOT NULL,
          syarat        jsonb NOT NULL,
          tindakan      text NOT NULL,
          pesan         text NOT NULL,
          sumber_jenis  text NOT NULL,
          sumber_ket    text NOT NULL,
          pemilik_id    text NOT NULL,
          pemilik_nama  text NOT NULL,
          penerima_id   text,
          penerima_nama text,
          mulai         date NOT NULL,
          sampai        date,
          potong_id     uuid,
          sampai_semula date,
          contoh        jsonb NOT NULL DEFAULT '[]',
          boleh_kecuali boolean NOT NULL DEFAULT false,
          boleh_ganti   boolean NOT NULL DEFAULT false,
          ganti         uuid,
          ubah_ket      text NOT NULL DEFAULT '',
          coba          jsonb,
          status        text NOT NULL DEFAULT 'draf',
          catatan       text NOT NULL DEFAULT '',
          oleh_id       text NOT NULL,
          oleh_nama     text NOT NULL,
          dibuat_pada   timestamptz NOT NULL,
          diajukan_pada timestamptz,
          diputus_id    text,
          diputus_nama  text,
          diputus_pada  timestamptz,
          henti_nama    text,
          henti_ket     text NOT NULL DEFAULT '',
          henti_pada    timestamptz,
          jalan         jsonb,
          versi         integer NOT NULL DEFAULT 1,
          CONSTRAINT aturan_sah CHECK (
              ke > 0 AND btrim(nama) <> '' AND btrim(pesan) <> '' AND btrim(sumber_ket) <> '' AND jsonb_typeof(syarat) = 'array' AND jsonb_array_length(syarat) > 0 AND jsonb_typeof(contoh) = 'array'
              AND objek IN ('toko', 'nota', 'barang', 'utang') AND tindakan IN ('info', 'saran', 'ingat', 'tugas') AND sumber_jenis IN ('surat', 'sop', 'keputusan', 'kontrak', 'tertulis', 'kebijakan')
              AND (tindakan = 'tugas') = (penerima_id IS NOT NULL) AND (penerima_id IS NULL) = (penerima_nama IS NULL) AND (sampai IS NULL OR sampai >= mulai) AND ganti IS DISTINCT FROM kode
              AND status IN ('draf', 'ajukan', 'sah', 'henti', 'batal') AND (status NOT IN ('ajukan', 'sah') OR (coba IS NOT NULL AND diajukan_pada IS NOT NULL))
              AND (status <> 'sah' OR (diputus_pada IS NOT NULL AND diputus_id <> oleh_id)) AND (status = 'henti') = (henti_pada IS NOT NULL) AND (status = 'henti') = (btrim(henti_ket) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_aturan_versi ON aturan (kode, ke);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_aturan_nomor ON aturan (nomor, ke);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_aturan_rancangan ON aturan (kode) WHERE status IN ('draf', 'ajukan');
      CREATE INDEX IF NOT EXISTS idx_aturan_status ON aturan (status, mulai);

      CREATE TABLE IF NOT EXISTS aturan_kecuali (
          id           uuid PRIMARY KEY,
          kode         uuid NOT NULL,
          kunci        text NOT NULL,
          nama         text NOT NULL,
          alasan       text NOT NULL,
          bukti        text NOT NULL,
          mulai        date NOT NULL,
          sampai       date NOT NULL,
          status       text NOT NULL DEFAULT 'usul',
          oleh_id      text NOT NULL,
          oleh_nama    text NOT NULL,
          pada         timestamptz NOT NULL,
          diputus_id   text,
          diputus_nama text,
          diputus_pada timestamptz,
          catatan      text NOT NULL DEFAULT '',
          versi        integer NOT NULL DEFAULT 1,
          CONSTRAINT aturan_kecuali_sah CHECK (
              btrim(kunci) <> '' AND btrim(alasan) <> '' AND btrim(bukti) <> '' AND sampai >= mulai AND status IN ('usul', 'sah', 'tolak', 'cabut')
              AND (status IN ('usul', 'cabut') OR diputus_pada IS NOT NULL) AND (status <> 'sah' OR diputus_id <> oleh_id))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_aturan_kecuali_usul ON aturan_kecuali (kode, kunci) WHERE status = 'usul';
      CREATE INDEX IF NOT EXISTS idx_aturan_kecuali_kode ON aturan_kecuali (kode, status);

      CREATE TABLE IF NOT EXISTS aturan_kena (
          kode           uuid NOT NULL,
          kunci          text NOT NULL,
          aturan_id      uuid NOT NULL REFERENCES aturan(id),
          objek          text NOT NULL,
          nama           text NOT NULL,
          isi            jsonb NOT NULL,
          sejak          timestamptz NOT NULL,
          hilang_pada    timestamptz,
          ditangani_id   text,
          ditangani_nama text,
          ditangani_ket  text NOT NULL DEFAULT '',
          ditangani_pada timestamptz,
          PRIMARY KEY (kode, kunci),
          CONSTRAINT aturan_kena_sah CHECK ((ditangani_pada IS NULL) = (ditangani_id IS NULL) AND (ditangani_pada IS NULL) = (btrim(ditangani_ket) = ''))
      );
      CREATE INDEX IF NOT EXISTS idx_aturan_kena_catatan ON aturan_kena (objek, kunci) WHERE hilang_pada IS NULL;
      CREATE INDEX IF NOT EXISTS idx_aturan_kena_versi ON aturan_kena (aturan_id);

      DO $aturan$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE ON aturan, aturan_kecuali, aturan_kena TO accapi_app;
          REVOKE DELETE, TRUNCATE ON aturan, aturan_kecuali, aturan_kena FROM accapi_app;
        END IF;
      END $aturan$;
      RESET lock_timeout;
    `,
  },
  {
    // 0092: alur kerja (Q814-Q823, Q849). Kembaran db/migrations/0092_alur_kerja.sql.
    nama: "alur kerja",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'alur_tugas'`,
    sql: `
      SET lock_timeout = '5s';

      CREATE TABLE IF NOT EXISTS alur (
          id            uuid PRIMARY KEY,
          kode          uuid NOT NULL,
          ke            integer NOT NULL,
          nomor         text NOT NULL,
          nama          text NOT NULL,
          tujuan        text NOT NULL,
          langkah       jsonb NOT NULL,
          pemulai       jsonb NOT NULL,
          pemilik_id    text NOT NULL,
          pemilik_nama  text NOT NULL,
          mulai         date NOT NULL,
          sampai        date,
          potong_id     uuid,
          sampai_semula date,
          ubah_ket      text NOT NULL DEFAULT '',
          coba          jsonb,
          status        text NOT NULL DEFAULT 'draf',
          catatan       text NOT NULL DEFAULT '',
          oleh_id       text NOT NULL,
          oleh_nama     text NOT NULL,
          dibuat_pada   timestamptz NOT NULL,
          diajukan_pada timestamptz,
          diputus_id    text,
          diputus_nama  text,
          diputus_pada  timestamptz,
          henti_nama    text,
          henti_ket     text NOT NULL DEFAULT '',
          henti_pada    timestamptz,
          versi         integer NOT NULL DEFAULT 1,
          CONSTRAINT alur_sah CHECK (
              ke > 0 AND btrim(nama) <> '' AND btrim(tujuan) <> '' AND jsonb_typeof(langkah) = 'array' AND jsonb_array_length(langkah) > 0 AND jsonb_typeof(pemulai) = 'object' AND (sampai IS NULL OR sampai >= mulai)
              AND status IN ('draf', 'ajukan', 'sah', 'henti', 'batal') AND (status NOT IN ('ajukan', 'sah') OR (coba IS NOT NULL AND diajukan_pada IS NOT NULL))
              AND (status <> 'sah' OR (diputus_pada IS NOT NULL AND diputus_id <> oleh_id)) AND (status = 'henti') = (henti_pada IS NOT NULL) AND (status = 'henti') = (btrim(henti_ket) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_alur_versi ON alur (kode, ke);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_alur_nomor ON alur (nomor, ke);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_alur_rancangan ON alur (kode) WHERE status IN ('draf', 'ajukan');
      CREATE INDEX IF NOT EXISTS idx_alur_status ON alur (status, mulai);

      CREATE TABLE IF NOT EXISTS alur_bersama (
          id        uuid PRIMARY KEY,
          nama      text NOT NULL,
          tugas     text NOT NULL,
          petugas   jsonb NOT NULL,
          jam       integer NOT NULL,
          hasil     jsonb NOT NULL,
          aktif     boolean NOT NULL DEFAULT true,
          oleh_id   text NOT NULL,
          oleh_nama text NOT NULL,
          pada      timestamptz NOT NULL,
          versi     integer NOT NULL DEFAULT 1,
          CONSTRAINT alur_bersama_sah CHECK (btrim(nama) <> '' AND btrim(tugas) <> '' AND jam > 0 AND jsonb_typeof(petugas) = 'object' AND jsonb_typeof(hasil) = 'array' AND jsonb_array_length(hasil) > 0)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_alur_bersama_nama ON alur_bersama (upper(nama)) WHERE aktif;

      CREATE TABLE IF NOT EXISTS alur_kerja (
          id           uuid PRIMARY KEY,
          nomor        text NOT NULL,
          alur_id      uuid NOT NULL REFERENCES alur(id),
          kode         uuid NOT NULL,
          judul        text NOT NULL,
          uraian       text NOT NULL DEFAULT '',
          rujukan      text NOT NULL DEFAULT '',
          pemulai_id   text NOT NULL,
          pemulai_nama text NOT NULL,
          status       text NOT NULL DEFAULT 'jalan',
          dibuat_pada  timestamptz NOT NULL,
          selesai_pada timestamptz,
          henti_nama   text,
          henti_ket    text NOT NULL DEFAULT '',
          versi        integer NOT NULL DEFAULT 1,
          CONSTRAINT alur_kerja_sah CHECK (
              btrim(judul) <> '' AND status IN ('jalan', 'selesai', 'henti') AND (status = 'jalan') = (selesai_pada IS NULL) AND (status = 'henti') = (henti_nama IS NOT NULL) AND (status = 'henti') = (btrim(henti_ket) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_alur_kerja_nomor ON alur_kerja (nomor);
      CREATE INDEX IF NOT EXISTS idx_alur_kerja_kode ON alur_kerja (kode, status, dibuat_pada);
      CREATE INDEX IF NOT EXISTS idx_alur_kerja_pemulai ON alur_kerja (pemulai_id, dibuat_pada);

      CREATE TABLE IF NOT EXISTS alur_tugas (
          kerja_id      uuid NOT NULL REFERENCES alur_kerja(id),
          urut          integer NOT NULL,
          langkah       text NOT NULL,
          nama          text NOT NULL,
          putaran       integer NOT NULL,
          status        text NOT NULL,
          dari          jsonb NOT NULL DEFAULT '[]',
          penerima      text NOT NULL,
          penerima_nama text NOT NULL,
          dibuka_pada   timestamptz,
          batas         timestamptz,
          hasil         text,
          catatan       text NOT NULL DEFAULT '',
          oleh_id       text,
          oleh_nama     text,
          selesai_pada  timestamptz,
          PRIMARY KEY (kerja_id, urut),
          CONSTRAINT alur_tugas_sah CHECK (
              urut > 0 AND putaran > 0 AND btrim(nama) <> '' AND btrim(penerima) <> '' AND status IN ('tunggu', 'buka', 'selesai', 'lewat') AND (status NOT IN ('buka', 'selesai') OR (dibuka_pada IS NOT NULL AND batas IS NOT NULL))
              AND (status = 'selesai') = (hasil IS NOT NULL) AND (status = 'selesai') = (oleh_id IS NOT NULL) AND (status = 'selesai') = (selesai_pada IS NOT NULL))
      );
      CREATE INDEX IF NOT EXISTS idx_alur_tugas_buka ON alur_tugas (penerima) WHERE status = 'buka';
      CREATE INDEX IF NOT EXISTS idx_alur_tugas_oleh ON alur_tugas (oleh_id) WHERE oleh_id IS NOT NULL;

      DO $alur$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE ON alur, alur_bersama, alur_kerja, alur_tugas TO accapi_app;
          REVOKE DELETE, TRUNCATE ON alur, alur_bersama, alur_kerja, alur_tugas FROM accapi_app;
        END IF;
      END $alur$;
      RESET lock_timeout;
    `,
  },
  {
    // 0093: dokumen untuk pihak luar dan tanda tangan (Q743, Q801). Kembaran db/migrations/0093_dokumen_luar.sql.
    nama: "dokumen untuk pihak luar",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'dokumen_setuju'`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE dokumen_berkas ADD COLUMN IF NOT EXISTS tanda jsonb;

      CREATE TABLE IF NOT EXISTS dokumen_tautan (
          id         uuid PRIMARY KEY,
          dokumen_id uuid NOT NULL REFERENCES dokumen(id),
          sidik      text NOT NULL,
          kode_sidik text NOT NULL,
          penerima   text NOT NULL,
          kontak     text NOT NULL DEFAULT '',
          unduh      boolean NOT NULL DEFAULT false,
          minta      boolean NOT NULL DEFAULT false,
          sampai     timestamptz NOT NULL,
          halaman    integer NOT NULL DEFAULT 0,
          salah      integer NOT NULL DEFAULT 0,
          oleh_id    text NOT NULL,
          oleh_nama  text NOT NULL,
          pada       timestamptz NOT NULL,
          cabut_nama text,
          cabut_pada timestamptz,
          cabut_ket  text NOT NULL DEFAULT '',
          CONSTRAINT dokumen_tautan_isi CHECK (sidik ~ '^[0-9a-f]{64}$' AND kode_sidik ~ '^[0-9a-f]{64}$' AND btrim(penerima) <> '' AND sampai > pada AND sampai <= pada + interval '31 days' AND halaman >= 0 AND salah >= 0 AND (cabut_pada IS NULL) = (cabut_nama IS NULL) AND (cabut_pada IS NULL OR btrim(cabut_ket) <> ''))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_tautan_sidik ON dokumen_tautan (sidik);
      CREATE INDEX IF NOT EXISTS idx_dokumen_tautan_dokumen ON dokumen_tautan (dokumen_id);

      CREATE TABLE IF NOT EXISTS dokumen_tautan_halaman (
          tautan_id uuid NOT NULL REFERENCES dokumen_tautan(id),
          urut      integer NOT NULL,
          isi       bytea NOT NULL,
          CONSTRAINT dokumen_tautan_halaman_pk PRIMARY KEY (tautan_id, urut)
      );

      CREATE TABLE IF NOT EXISTS dokumen_tautan_catat (
          id        uuid PRIMARY KEY,
          tautan_id uuid NOT NULL REFERENCES dokumen_tautan(id),
          jenis     text NOT NULL,
          alamat    text NOT NULL DEFAULT '',
          perangkat text NOT NULL DEFAULT '',
          pada      timestamptz NOT NULL,
          CONSTRAINT dokumen_tautan_catat_isi CHECK (jenis IN ('buka', 'unduh', 'salah', 'setuju'))
      );
      CREATE INDEX IF NOT EXISTS idx_dokumen_tautan_catat ON dokumen_tautan_catat (tautan_id, pada);

      -- Satu baris = satu orang menyetujui satu berkas: lewat akunnya (sandi diminta lagi) atau lewat tautan.
      CREATE TABLE IF NOT EXISTS dokumen_setuju (
          id         uuid PRIMARY KEY,
          dokumen_id uuid NOT NULL REFERENCES dokumen(id),
          sidik      text NOT NULL,
          user_id    text,
          tautan_id  uuid REFERENCES dokumen_tautan(id),
          nama       text NOT NULL,
          jabatan    text NOT NULL DEFAULT '',
          pernyataan text NOT NULL,
          alamat     text NOT NULL DEFAULT '',
          perangkat  text NOT NULL DEFAULT '',
          pada       timestamptz NOT NULL,
          CONSTRAINT dokumen_setuju_isi CHECK (num_nonnulls(user_id, tautan_id) = 1 AND sidik ~ '^[0-9a-f]{64}$' AND btrim(nama) <> '' AND btrim(pernyataan) <> '')
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_setuju_akun ON dokumen_setuju (dokumen_id, user_id) WHERE user_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS uq_dokumen_setuju_tautan ON dokumen_setuju (tautan_id) WHERE tautan_id IS NOT NULL;

      DO $luar$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT, UPDATE ON dokumen_tautan TO accapi_app;
          GRANT SELECT, INSERT, DELETE ON dokumen_tautan_halaman TO accapi_app;
          GRANT SELECT, INSERT ON dokumen_tautan_catat, dokumen_setuju TO accapi_app;
          REVOKE DELETE, TRUNCATE ON dokumen_tautan, dokumen_tautan_catat, dokumen_setuju FROM accapi_app;
          REVOKE UPDATE ON dokumen_tautan_halaman, dokumen_tautan_catat, dokumen_setuju FROM accapi_app;
          REVOKE TRUNCATE ON dokumen_tautan_halaman FROM accapi_app;
        END IF;
      END $luar$;
      RESET lock_timeout;
    `,
  },
  {
    // 0094: perkiraan penjualan sampai principal, kategori, barang, toko, dan kota (Q324). Kembaran db/migrations/0094_ramal_rinci.sql.
    nama: "perkiraan penjualan rinci",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'ramal_rinci'`,
    sql: `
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
    `,
  },
  {
    // 0095: diskon rupiah dan keterangan tiap retur. Kembaran db/migrations/0095_diskon_retur.sql.
    nama: "diskon dan keterangan retur",
    sudahAda: `SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'retur_barang' AND column_name = 'keterangan'`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE retur_barang ADD COLUMN IF NOT EXISTS diskon double precision;
      ALTER TABLE retur_barang ADD COLUMN IF NOT EXISTS keterangan text;
      RESET lock_timeout;
    `,
  },
  {
    // 0096: awalan nama barang tiap master dan nomor telepon toko. Kembaran db/migrations/0096_telepon_toko.sql.
    nama: "awalan nama barang dan telepon toko",
    sudahAda: `SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'toko_telepon'`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE master_barang ADD COLUMN IF NOT EXISTS awalan text NOT NULL DEFAULT '';
      CREATE TABLE IF NOT EXISTS toko_telepon (
          id         uuid PRIMARY KEY,
          kode_toko  text NOT NULL,
          cust_code  text NOT NULL,
          sales_code text NOT NULL,
          principle  text NOT NULL,
          tanggal    date NOT NULL,
          status     text NOT NULL,
          nomor      text,
          alasan     text,
          oleh       text NOT NULL,
          oleh_nama  text NOT NULL,
          pada       timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT toko_telepon_isi CHECK (
              (status IN ('benar', 'ganti', 'baru') AND nomor IS NOT NULL AND nomor ~ '^0[1-9][0-9]{7,11}$' AND alasan IS NULL)
              OR (status = 'belum' AND nomor IS NULL AND alasan IS NOT NULL AND alasan IN ('pemilik_tidak_ada', 'tidak_mau', 'tidak_punya')))
      );
      CREATE INDEX IF NOT EXISTS idx_toko_telepon ON toko_telepon (kode_toko, pada DESC);
      DO $telepon$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'accapi_app') THEN
          GRANT SELECT, INSERT ON toko_telepon TO accapi_app;
          REVOKE UPDATE, DELETE, TRUNCATE ON toko_telepon FROM accapi_app;
        END IF;
      END $telepon$;
      RESET lock_timeout;
    `,
  },
  {
    // 0098: alur toko baru sampai menjadi pelanggan Accurate (tahap Tax, kode outlet). Kembaran db/migrations/0098_alur_noo.sql.
    nama: "alur toko baru",
    sudahAda: `SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'noo_toko' AND column_name = 'kode_outlet'`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE noo_toko
          ADD COLUMN IF NOT EXISTS kota text,
          ADD COLUMN IF NOT EXISTS alamat_ktp text,
          ADD COLUMN IF NOT EXISTS mirip text[],
          ADD COLUMN IF NOT EXISTS alasan_beda text,
          ADD COLUMN IF NOT EXISTS pemilik_sama text[],
          ADD COLUMN IF NOT EXISTS pajak_oleh text,
          ADD COLUMN IF NOT EXISTS pajak_oleh_nama text,
          ADD COLUMN IF NOT EXISTS pajak_pada timestamptz,
          ADD COLUMN IF NOT EXISTS ditolak_tahap text,
          ADD COLUMN IF NOT EXISTS ditolak_oleh_nama text,
          ADD COLUMN IF NOT EXISTS ditolak_pada timestamptz,
          ADD COLUMN IF NOT EXISTS kode_outlet text;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_noo_kode_outlet ON noo_toko (kode_outlet) WHERE kode_outlet IS NOT NULL;
      ALTER TABLE noo_toko DROP CONSTRAINT IF EXISTS noo_toko_status;
      ALTER TABLE noo_toko ADD CONSTRAINT noo_toko_status CHECK (status IN ('menunggu_spv', 'menunggu_tax', 'disetujui', 'ditolak', 'terdaftar'));
      RESET lock_timeout;
    `,
  },
  {
    // 0099: akun Incaso hanya melihat bagiannya sendiri (owner 30 Des 2026). Kembaran db/migrations/0099_incaso_akun.sql.
    nama: "akun incaso",
    sudahAda: `SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('incaso_bagian') AND conname = 'incaso_bagian_jenis' AND pg_get_constraintdef(oid) LIKE '%akun%'`,
    sql: `
      SET lock_timeout = '5s';
      ALTER TABLE incaso_bagian DROP CONSTRAINT IF EXISTS incaso_bagian_jenis, ADD CONSTRAINT incaso_bagian_jenis CHECK (jenis IN ('sales', 'toko', 'akun'));
      RESET lock_timeout;
    `,
  },
];

async function main() {
  // DATABASE_MIGRATION_URL: role ber-hak DDL, terpisah dari role aplikasi. Role aplikasi
  // (accapi_app) sengaja bukan owner tabel — runbook L1g — dan Postgres menolak ALTER TABLE
  // dari non-owner. Kalau tidak di-set, jatuh ke DATABASE_URL seperti semula.
  const url = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL || "";
  if (!url.startsWith("postgres")) {
    console.log("[migrate-pg] DATABASE_URL bukan Postgres — dilewati.");
    process.exit(0);
  }

  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 15_000 });

  try {
    for (const m of migrations) {
      // Cek dulu lewat information_schema (read-only, tidak butuh hak DDL). Postgres memeriksa
      // kepemilikan tabel SEBELUM IF NOT EXISTS sempat berlaku, jadi tanpa cek ini ALTER tetap
      // ditolak walau kolomnya sudah ada — dan karena kegagalan mematikan container, hasilnya
      // crash loop permanen: "no available server" di proxy.
      const { rowCount } = await pool.query(m.sudahAda);
      if (rowCount) {
        console.log(`[migrate-pg] SKIP ${m.nama} (sudah ada)`);
        continue;
      }
      await pool.query(m.sql);
      console.log(`[migrate-pg] OK ${m.nama}`);
    }
    console.log(`[migrate-pg] ${migrations.length} migrasi selesai.`);
  } catch (error) {
    // Sengaja MEMATIKAN container: kode yang butuh kolom ini sudah ikut di image yang sama.
    // Start dengan skema setengah jadi berarti error muncul nanti, di tangan user, pada
    // request acak — jauh lebih mahal daripada gagal start yang langsung terlihat di log.
    console.error("[migrate-pg] GAGAL:", String(error?.message || error));
    console.error("[migrate-pg] Kalau pesannya soal owner/permission: role aplikasi memang bukan owner tabel.");
    console.error("[migrate-pg] Jalankan DDL-nya sekali sebagai role owner (lihat docs/handover/), atau set");
    console.error("[migrate-pg] DATABASE_MIGRATION_URL ke role yang berhak DDL. Setelah kolomnya ada, migrasi ini di-skip.");
    process.exit(1);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
