-- =====================================================================
-- Grup akses untuk posisi yang belum punya grup (owner 28 Des 2026: "kamu buatkan saja akses grup untuk posisi yang belum ada").
--
-- Yang dilakukan: membuat grup di bawah beserta izinnya. TIDAK ada orang yang dimasukkan; anggotanya diisi di Kelola Akses Grup.
--   Grup lama tidak disentuh. Nama yang sudah ada dilewati utuh, jadi grup yang sudah diubah admin tidak tertimpa. Idempoten: jalan kedua = 0 grup.
-- Pemisahan tugas: yang menyusun dan yang mengesahkan selalu di grup berbeda (gaji, aturan, alur, pemasok, dokumen, pelatihan, materi jualan,
--   hubungan toko NKA, tutup buku, selisih stok, barang baru, batas nilai pembelian). Satu orang boleh memegang beberapa grup, tetapi pemisahan itu hilang bila ia memegang keduanya.
-- Sengaja tidak diberikan ke grup mana pun: pusat_barang.ganti_nama (menulis ke Accurate), order.robot_dome, form_kontrol.noo_* dan lokasi_bebas (hanya Admin).
--
-- Jalankan SESUDAH image yang memuat kunci dokumen.bagikan terpasang:
--   docker exec -i accapi-postgres psql -U accapi -d accapi -v ON_ERROR_STOP=1 < docs/handover/RBAC_PRESET_POSISI.sql
-- Uji: lib/rbac/preset-posisi-pg.test.ts.
-- =====================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

WITH isi(nama, ket, izin) AS (VALUES
    ('HRD', 'Petugas HRD: data karyawan, kehadiran, rekrutmen, pelatihan, dan penilaian', 'karyawan.lihat karyawan.kelola karyawan.pribadi karyawan.hadir kinerja.lihat kinerja.kelola rekrutmen.kelola pelatihan.kelola'),
    ('Kepala HRD', 'Mengatur jam kerja dan cuti, serta mengesahkan rekrutmen, materi pelatihan, dan ukuran penilaian', 'karyawan.lihat karyawan.pribadi karyawan.atur kinerja.lihat kinerja.sahkan rekrutmen.sahkan pelatihan.sahkan'),
    ('Petugas Kehadiran', 'Laporan mesin absen dan pembetulan absen, tanpa data pribadi', 'karyawan.lihat karyawan.hadir'),
    ('Penerima Pengaduan', 'Orang yang ditunjuk menerima pengaduan karyawan', 'karyawan.aduan'),
    ('Penyusun Gaji', 'Menyusun gaji. Tidak memeriksa dan tidak mengesahkan', 'gaji.lihat gaji.kelola'),
    ('Pemeriksa Gaji', 'Memeriksa gaji dan memasukkan insentif', 'gaji.lihat gaji.periksa'),
    ('Pengesah Gaji', 'Mengesahkan cara hitung, nilai, dan gaji', 'gaji.lihat gaji.sahkan'),
    ('Pembayar Gaji', 'Mengunduh daftar bayar dan mencatat pembayarannya', 'gaji.lihat gaji.unduh gaji.bayar'),
    ('Kepala Bagian', 'Meminta karyawan baru, menjawab temuan pemeriksaan bagiannya, dan menjadwalkan rapat', 'rekrutmen.ajukan periksa.tanggapi rapat.buat aturan.view alur.view pemulihan.isi'),
    ('Urusan Umum', 'Petugas umum: permintaan, aset, kendaraan, pemasok, dan dokumen', 'umum.kelola pemasok.lihat pemasok.kelola dokumen.lihat dokumen.kelola'),
    ('Kepala Urusan Umum', 'Menyetujui pembelian sampai batas nilai, mengesahkan pemasok dan dokumen', 'umum.setuju pemasok.lihat pemasok.sahkan dokumen.lihat dokumen.sahkan dokumen.bagikan'),
    ('Pembelian', 'Saran beli, pesanan ke principal, pasangan LPB, dan usulan barang baru', 'pembelian.lihat pembelian.catat pembelian.harga gudang.lihat stok.lihat profil_principal.lihat pusat_barang.lihat pusat_barang.usul kasus.pembelian'),
    ('Kepala Pembelian', 'Aturan beli, stok pengaman, target principal, dan bahan negosiasi', 'pembelian.lihat pembelian.atur pembelian.harga gudang.lihat stok.lihat stok.atur profil_principal.lihat profil_principal.angka profil_principal.catat kasus.pembelian'),
    ('Petugas Gudang', 'Mencatat isi gudang dan barang kembali. Tidak melihat jumlah stok supaya hitungannya jujur', 'gudang.catat pengiriman.gudang pusat_barang.gudang'),
    ('Kepala Gudang', 'Rak, barang bermasalah, selisih LPB, dan jadwal hitung', 'gudang.lihat gudang.atur stok.lihat pengiriman.lihat pengiriman.gudang'),
    ('Koordinator Pengiriman', 'Menyusun dan menutup perjalanan, serta keluhan pengiriman', 'pengiriman.lihat pengiriman.atur stok.lihat kasus.distribusi'),
    ('Driver', 'Bukti serah terima untuk perjalanannya sendiri', 'pengiriman.driver'),
    ('Accounting', 'Tutup buku, selisih stok, langkah terakhir persetujuan promo, dan penutupan hari bagian Accounting', 'buku.lihat buku.catat gudang.lihat gudang.setuju kasir.view kasir.tutup_accounting persetujuan_promo.accounting'),
    ('Kepala Accounting', 'Mengesahkan dan membuka kembali tutup buku, serta mengesahkan ukuran nilai uang', 'buku.lihat buku.setuju buku.atur gudang.lihat kasir.view kpi.lihat kpi.sahkan_finance'),
    ('Kas dan Bank', 'Konfirmasi saldo, rekening koran, biaya rutin, dan penggantian uang karyawan', 'kas.lihat kas.catat umum.bayar'),
    ('Kepala Finance', 'Saldo minimum, dana principal, cara membagi biaya, dan piutang lintas principal', 'kas.lihat kas.atur dana.lihat dana.setuju profil_principal.lihat profil_principal.angka profil_principal.atur kredit.lihat pelanggan.lihat pelanggan.semua_divisi kpi.lihat'),
    ('Petugas Anggaran', 'Menyusun anggaran. Tidak melihat laba', 'manajemen.catat'),
    ('Credit Control', 'Memutus pengajuan kredit dan memberi pengecualian', 'kredit.lihat kredit.putus'),
    ('Admin Collection', 'Memeriksa bukti bayar untuk pengajuan kredit', 'kredit.lihat kredit.periksa_bukti'),
    ('Admin Promo', 'Dana marketing, program toko dan buktinya, serta jawaban keberatan toko', 'dana.lihat dana.catat program_toko.lihat program_toko.kelola program_toko.periksa materi_jualan.tulis kasus.promo'),
    ('BD', 'Pengembangan usaha: toko di semua divisi, jaringan NKA, katalog barang, dan kesepakatan principal', 'pelanggan.lihat pelanggan.semua_divisi nka.lihat nka.kelola pusat_barang.lihat pusat_barang.relasi materi_jualan.sahkan profil_principal.lihat profil_principal.catat'),
    ('Supervisor NKA', 'Jaringan toko, gudang, dan outlet NKA di divisinya', 'nka.lihat nka.kelola nka.cek'),
    ('Pengecek Outlet NKA', 'Mengecek outlet dari ponsel', 'nka.cek'),
    ('Admin Master', 'Mengesahkan barang, toko dengan beberapa kode, dan hubungan toko NKA. Usulannya datang dari Pembelian', 'pusat_barang.lihat pusat_barang.sahkan pelanggan.sahkan_toko nka.lihat nka.sahkan kasus.master'),
    ('Koordinator Kasus', 'Semua kasus antar bagian, petugas, dan penggantinya', 'kasus.atur'),
    ('Pemeriksa Internal', 'Internal audit: pemeriksaan, temuan, dan batas pemeriksaan otomatis', 'periksa.lihat periksa.catat periksa.rahasia periksa.atur buku.lihat kasir.view'),
    ('Direksi', 'Laba, anggaran, keputusan, batas nilai pembelian, dan laporan semua bagian. Tanpa nominal gaji', 'manajemen.lihat manajemen.setuju manajemen.atur periksa.lihat periksa.rahasia kas.lihat buku.lihat dana.lihat profil_principal.lihat profil_principal.angka pelanggan.lihat pelanggan.semua_divisi kredit.lihat kpi.lihat pembelian.lihat pembelian.harga gudang.lihat stok.lihat karyawan.lihat kinerja.lihat umum.setuju_atas umum.atur dokumen.lihat dokumen.rahasia pemasok.lihat rapat.buat rapat.semua otomatis.view perbaikan.semua aturan.view alur.view'),
    ('Penyusun Aturan', 'Menyusun aturan perusahaan dan alur kerja', 'aturan.view aturan.susun alur.view alur.susun super_ai.panduan'),
    ('Pengesah Aturan', 'Mengesahkan aturan dan alur yang disusun orang lain, serta menilai usulan perbaikan', 'aturan.view aturan.sahkan alur.view alur.sahkan perbaikan.nilai perbaikan.semua'),
    ('IT Support', 'Pekerjaan otomatis, gangguan sistem, dan kuota SuPer AI', 'otomatis.view otomatis.atur pemulihan.periksa pemulihan.kelola super_ai.kelola')
),
baru AS (
    INSERT INTO access_group (id, name, description, is_preset, created_at, updated_at)
    SELECT gen_random_uuid()::text, nama, ket, false, now(), now() FROM isi
    ON CONFLICT (name) DO NOTHING
    RETURNING id, name, description
),
izin AS (
    INSERT INTO group_permission (group_id, permission_key)
    SELECT b.id, k FROM baru b JOIN isi ON isi.nama = b.name CROSS JOIN LATERAL regexp_split_to_table('dashboard.view ' || isi.izin, ' ') AS k
    RETURNING group_id, permission_key
),
jejak AS (
    INSERT INTO permission_audit_log (id, actor_user_id, actor_name, action, target_group_id, detail, created_at)
    SELECT gen_random_uuid()::text, NULL, 'SQL RBAC_PRESET_POSISI', 'group.create', b.id,
           jsonb_build_object('name', b.name, 'description', b.description, 'added', (SELECT jsonb_agg(permission_key ORDER BY permission_key) FROM izin WHERE group_id = b.id), 'sumber', 'docs/handover/RBAC_PRESET_POSISI.sql'), now()
    FROM baru b
    RETURNING target_group_id
)
SELECT (SELECT count(*) FROM baru) AS grup_dibuat, (SELECT count(*) FROM izin) AS izin_dipasang, (SELECT count(*) FROM jejak) AS audit,
       (SELECT string_agg(nama, ', ') FROM isi WHERE nama NOT IN (SELECT name FROM baru)) AS sudah_ada_dilewati;

COMMIT;
