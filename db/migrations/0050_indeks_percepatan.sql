-- =====================================================================
-- Indeks percepatan (owner 19 Des 2026, "akses maksimal 1 detik"). Diukur di produksi 19 Des 2026 (pg_stat_user_tables):
--
--   idx_item_no                    item(no): tabel barang hanya berindeks id, sementara harga, order, rekapan nota, dan pencarian barang
--                                  mencari per KODE -> 40.770 pindaian penuh (171 juta baris dibaca).
--   idx_sales_invoice_belum_lunas  parsial (outstanding > 0.5): nota belum lunas per pelanggan (Form Tagihan, nota rute, nota dekat rute)
--                                  tanpa memindai 302 rb faktur (22,9 rb yang belum lunas).
--   idx_customer_no_baku           upper(btrim("customerNo")): kode pelanggan tanpa beda huruf/spasi (tabel pelanggan: 9.615 pindaian penuh).
--   idx_customer_kode_dasar        kode pelanggan tanpa SATU akhiran divisi ("C-1-CS" -> "C-1") = kode toko JKS. Ekspresinya HARUS sama
--                                  dengan lib/form-kontrol/db.ts bacaPelangganCabang dan app/api/customers/rute.
--   Rentang tanggal faktur TIDAK butuh indeks baru: lib/tgl-faktur memakai idx_sales_invoice_trans_date yang sudah ada.
--
-- Indeks saja (tanpa kolom/batasan baru): kode berjalan benar dengan atau tanpa indeks ini. Karena itu TIDAK seperti migrasi skema, galat di
-- sini hanya PERINGATAN (blok DO ... EXCEPTION) — container tetap hidup dan entri migrate-pg "indeks percepatan" mencoba lagi di start
-- berikutnya (sudahAda = keempat indeks ada). CREATE INDEX biasa menahan TULIS tabel selama dibangun (terbesar: sales_invoice, hitungan detik).
-- =====================================================================
SET lock_timeout = '5s';
DO $$ BEGIN
  CREATE INDEX IF NOT EXISTS idx_item_no ON item (no);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'indeks idx_item_no belum terpasang: %', SQLERRM;
END $$;
DO $$ BEGIN
  CREATE INDEX IF NOT EXISTS idx_sales_invoice_belum_lunas ON sales_invoice (customer_no) WHERE outstanding > 0.5;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'indeks idx_sales_invoice_belum_lunas belum terpasang: %', SQLERRM;
END $$;
DO $$ BEGIN
  CREATE INDEX IF NOT EXISTS idx_customer_no_baku ON customer ((upper(btrim("customerNo"))));
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'indeks idx_customer_no_baku belum terpasang: %', SQLERRM;
END $$;
DO $$ BEGIN
  CREATE INDEX IF NOT EXISTS idx_customer_kode_dasar ON customer ((regexp_replace(upper(btrim("customerNo")), '-[^-]+$', '')));
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'indeks idx_customer_kode_dasar belum terpasang: %', SQLERRM;
END $$;
RESET lock_timeout;
