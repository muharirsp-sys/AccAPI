-- 0097: pemakaian SuPer AI untuk membagi nama barang baru di Master Barang ikut tercatat (owner 29 Des 2026). Hanya menambah satu nilai yang boleh, idempoten.
-- Kembaran: scripts/migrate-pg.mjs. Daftar fiturnya = FITUR di lib/super-ai/aturan.ts.
SET lock_timeout = '5s';
ALTER TABLE super_ai_pemakaian DROP CONSTRAINT IF EXISTS super_ai_pemakaian_isi, ADD CONSTRAINT super_ai_pemakaian_isi CHECK (masuk >= 0 AND keluar >= 0 AND ms >= 0 AND fitur IN ('saran', 'asisten', 'diagnosis', 'master_barang')
    AND hasil IN ('ai', 'ditolak', 'gagal', 'ditahan', 'sibuk', 'mati', 'kuota', 'batas_akun'));
RESET lock_timeout;
