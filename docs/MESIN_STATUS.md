<!--
Tujuan: Daftar semua mesin status (state machine) di AccAPI: di mana statusnya disimpan, nilainya, dan
        berkas mana yang memegang aturannya. Dibaca manusia dan agen SEBELUM menyentuh kolom status apa pun.
Caller: Developer, reviewer, agen (AGENTS.md "Mesin status").
Dependensi: db/schema.ts, lib/**, python_backend/**. Sapuan kode 16 Nov 2026 pada main b841ced8.
Side Effects: Dokumentasi saja.
-->
# Mesin status AccAPI

## Aturannya (satu, untuk semua)

1. **Satu berkas pure per mesin.** Nilai status (union/`as const`), siapa boleh pindah ke mana, dan ambang waktunya
   tinggal di satu modul tanpa DB — contoh rumah: `lib/rekapan-nota/wave-state.ts`.
2. **Server dan layar mengimpor dari berkas itu.** Route tidak menulis `if (status !== "...")` sendiri; komponen tidak
   menyalin daftar status atau syarat tombol.
3. **Kolomnya bertipe.** `text("status").$type<Union>()` di `db/schema.ts` (hanya tipe, tanpa migrasi) supaya literal
   salah ketik gagal di `tsc`. CHECK di database menyusul lewat migrasi biasa bila nilainya sudah bersih.
4. **Tulisnya atomik.** `UPDATE ... WHERE status = <asal>` atau baris terkunci; bukan baca-lalu-tulis.
5. **Satu tes.** Perilaku yang dikunci ada di `lib/mesin-status.test.ts` atau tes modulnya.

Tanpa pustaka baru: pola ini sudah dipakai wave, kasir, dan percobaan tulis Accurate.

## Daftar

Kolom **Aturan**: `satu` = sudah satu sumber · `sebagian` = ada fungsi pure tapi masih ada penulis/salinan di luar ·
`tersebar` = literal dan `if` per route/komponen.

### Tulis ke Accurate, sinkron, anti-ganda

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Percobaan pembayaran pembelian | `accurate_write_attempt.state` | sending, posted, rejected, unknown, not_sent, resolved_absent | satu | `lib/accurate-write-attempt.ts` + CHECK + trigger (`DDL_ADR004.sql`). `rejected` tidak pernah dihasilkan kode. |
| Antrean faktur | `invoice_outbox.state` | queued, sending, posted, unknown, rejected | satu (sejak PR ini) | `lib/accurate-invoice-write.ts`: `OUTBOX_STATES`, `sendable/resendable/discardable`, `DISCARDABLE_STATES`, `SAPU_SETELAH_MENIT`. Belum ada CHECK. Label layar masih 4 peta (sengaja beda sudut pandang; belum disatukan). |
| Kunci pelunasan | `idempotency_log.status` | PROCESSING, SENDING, SUCCESS, FAILED, UNKNOWN | sebagian | `lib/idempotency-lock.ts`, `lib/idempotency-resolve.ts` (UNKNOWN → SUCCESS juga oleh `lib/pelunasan/tutup-terbukti.ts` bila terbukti di Accurate). Teks bebas, literal di ±6 berkas. |
| Izin timpa sekali pakai | `idempotency_override.consumed_at` | null → waktu | satu | `lib/sales-receipt-guard.ts` (FOR UPDATE SKIP LOCKED). |
| Sinkron master | `sync_state.status` | idle, syncing, error (+ `running` dari sinkron harga) | tersebar | `lib/sync.ts`, `lib/item-price-sync.ts`. Tidak ada yang membaca kolom ini. |
| Sesi Accurate | `accurate_oauth_session` (kolom nullable) | tanpa token → token → sesi di DB X → dihapus | tersebar | `lib/accurate-session.ts`. |
| Rekonsiliasi | `reconciliation_run.status` | processing, success, failed | satu | `lib/off-program-control/reconciliation-store.ts` + CHECK. Run macet `processing` tidak disapu. |

### Kasus antarbagian

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Kasus antarbagian | `kasus.status` | terbuka → dikerjakan ↔ menunggu; semuanya → selesai (hanya oleh pemeriksaan ulang, juga bila semua dokumennya dikecualikan), selesai → terbuka bila masalahnya kembali atau pengecualiannya dibatalkan | satu | `lib/kasus/aturan.ts` (`periksaAksi`, `rencanaSapuan`, `masihBuka`, `perluDilihat`) + CHECK; ditulis di `lib/kasus/db.ts` di bawah baris terkunci. Tingkat eskalasi 0-4 diturunkan dari tenggat (`eskalasi`). Uji `lib/kasus/aturan.test.ts`, `lib/kasus/kasus-pg.test.ts`. |
| Dokumen kasus | `kasus_dokumen.status` | bermasalah ↔ beres; bermasalah ↔ dikecualikan | satu | `rencanaSapuan`; dokumen yang belum bisa dipastikan (`terjangkau` false: sedang dikirim ulang, masih ditunggu, di luar jendela) tetap bermasalah. Pengecualian hanya `kasus.atur`, beralasan, dan bukan orang yang pernah menjadi penanggung jawab saat kasusnya dikerjakan (`kasus_event.pelaksana`). |
| Bantuan kasus | `kasus_bantuan.status` | diminta → dijawab / tidak_perlu | satu | `lib/kasus/db.ts` `tindakKasus`; ditutup `tidak_perlu` saat kasusnya selesai. |
| Keluhan pelanggan | `keluhan.status` | diterima → diputuskan → dilaksanakan → selesai; dilaksanakan → diterima bila toko menyatakan belum beres (`putaran` + 1); diterima → dibatalkan | satu | `lib/keluhan/aturan.ts` `periksaAksi` + CHECK (0071); ditulis di `lib/keluhan/db.ts` `tindakKeluhan` di bawah baris terkunci. Memutuskan butuh transaksi yang sudah dipastikan; yang melaksanakan tidak menjawab untuk toko. Uji `lib/keluhan/aturan.test.ts`, `lib/keluhan/keluhan-pg.test.ts`. |
| Bukti program toko | `program_toko_bukti.status` | menunggu → diterima atau ditolak; diterima → ditolak bila belakangan ternyata salah; sesudah ditolak dikirim bukti baru | satu | `lib/program-toko/aturan.ts` `bolehKirim`, `periksaPutusan` + CHECK dan indeks unik (0072: satu bukti yang tidak ditolak per program, toko, dan masa); ditulis di `lib/program-toko/db.ts` di bawah baris terkunci. Yang mengirim tidak memeriksa buktinya sendiri. Status tokonya dihitung `statusToko`, tidak disimpan. Uji `lib/program-toko/aturan.test.ts`, `lib/program-toko/program-toko-pg.test.ts`. |
| Materi jualan | `materi_jualan.status` | menunggu → berlaku, ditolak, atau dicabut (dibatalkan penulisnya); berlaku → dicabut, juga otomatis saat penggantinya disahkan. Isi tidak pernah diubah | satu | `lib/keberatan/aturan.ts` `periksaPutusan` + CHECK (0073: pengesah bukan penulis, alasan wajib untuk ditolak dan dicabut); ditulis di `lib/keberatan/db.ts` `putusMateri` di bawah baris terkunci; pengesahan ditolak bila masa berlakunya sudah lewat, atau bila pengganti belum mulai berlaku atau materi yang diganti sudah tidak berlaku |
| Hubungan NKA | `nka_hubungan.status` | menunggu → sah atau ditolak; menunggu/sah → dilepas (juga otomatis saat gudang atau outletnya ditutup, atau namanya diganti; nama baru diajukan lagi sebagai baris menunggu) | satu | `lib/nka/aturan.ts` `periksaHubungan` + CHECK dan indeks unik (0074: pengesah bukan penghubung dan bukan yang mengganti namanya, satu kode untuk satu titik); ditulis di `lib/nka/db.ts` `putusHubungan` di bawah baris terkunci, semua atau tidak satu pun. |
| Urusan NKA | `nka_urusan.status` | dikerjakan ↔ menunggu → disetujui, ditolak, atau batal; yang selesai → dikerjakan lewat "buka lagi" dengan alasan | satu | `lib/nka/aturan.ts` `periksaUrusan` + CHECK (0074: disetujui wajib berdokumen, kontrak wajib bertanggal akhir); ditulis di `lib/nka/db.ts` `ubahUrusan`. Tiap tindakan membawa `versi` yang dilihat di layar; sudah berubah = 409. |

### Gudang

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Barang datang | `gudang_datang.status` | tunggu → cocok (otomatis atau dipilih petugas) atau beda; beda → tuntas; tunggu → tuntas bila LPB-nya tidak akan ada; tuntas tanpa LPB → cocok atau beda bila LPB-nya ternyata dibuat. Dihitung ulang tiap LPB itu berubah di Accurate: cocok ↔ beda, dan kembali ke tunggu bila LPB-nya dihapus (juga dari tuntas, bila tuntas itu untuk LPB tersebut) | satu | `lib/gudang/cermin.ts` `nilaiLpb` (satu-satunya penulis selain pencatatan dan penyelesaian di `datang.ts`), di bawah `kunciDatang` + CHECK dan indeks unik (0075: satu LPB untuk satu barang datang). Penyelesaian selisih wajib menyebut penyebab dan catatannya; bila LPB-nya kemudian berubah, keterangan lamanya tersimpan di riwayat (`lpb_berubah`). |
| Barang bermasalah | `gudang_masalah.status` | menunggu → layak atau tidak_layak; tidak_layak → selesai, atau layak bila keputusannya diganti sebelum barangnya keluar; selesai → tidak_layak (otomatis) bila yang ditutup tanpa dokumen ternyata tertulis di LPB | satu | `lib/gudang/db.ts` `putusMasalah`, `selesaiMasalah` + CHECK (0075: pemutus bukan pelapor). Selesai butuh dokumen Accurate yang mengeluarkan barang itu, dengan jumlah yang cukup dan tanggal yang tidak jauh lebih lama; yang jumlahnya tepat sama ditutup otomatis (`tutupKeluar`: pindah gudang, retur pembelian, penyesuaian). Yang keluar baru sebagian memecah catatannya: bagian itu selesai, sisanya tetap terbuka. Bagian barang datang yang tidak tertulis di LPB ditutup tanpa dokumen (`TANPA_DOKUMEN`), sesudah LPB-nya jelas. |
| Barang di hitungan | `gudang_hitung_barang.status` | belum → cocok atau ulang; ulang → cocok, ulang, atau beda; beda → dijelaskan → disetujui → tercatat; dijelaskan → beda bila dikembalikan; cocok, beda, dijelaskan, atau disetujui → ulang bila Kepala Gudang meragukannya (hitungan sebelumnya tidak dipakai lagi, `dari_putaran`); belum atau ulang → dilewati | satu | `lib/gudang/aturan.ts` `nilaiHitung` + CHECK (0075: berselisih wajib berangka); ditulis di `lib/gudang/hitung.ts` di bawah kunci barang. Yang menghitung terakhir tidak mengulang sendiri, dan yang menyetujui bukan yang menghitung maupun yang menulis sebabnya. |
| Hitungan | `gudang_hitung.status` | berjalan → selesai, hanya bila tidak ada selisih yang masih terbuka | satu | `selesaikanHitung` + CHECK. Yang belum sempat dihitung menjadi dilewati. |
| Barcode usulan | `gudang_barcode.status` | menunggu → sah atau ditolak | satu | `putusBarcode` + CHECK dan indeks unik (0075: pemutus bukan pengusul). Barcode yang menunggu belum dikenali pemindai. |
| Pindah gudang | dihitung saat dibaca | jalan → sampai atau beda → selesai | satu | `keadaanPindah`: Accurate (`FULL_RECEIVED`) yang menutup; hitungan penerima hanya menjelaskan keadaan sebelum itu. |

### Pembelian

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Pesanan ke principal | `beli_pesanan.status` | dipesan → dikonfirmasi (boleh diperbarui) → selesai atau batal | satu | `lib/pembelian/db.ts` `konfirmasiPesanan`, `tutupPesanan` di bawah baris terkunci + CHECK (0077: selesai atau batal wajib bertanggal dan bernama). Batal = ditutup sebelum ada LPB. Tiap tindakan membawa `versi` yang dilihat di layar; sudah berubah = 409. |
| Keadaan pesanan | dihitung saat dibaca | menunggu, dikonfirmasi, sebagian, lengkap, nihil, ditutup, batal; ditambah selisihnya | satu | `lib/pembelian/aturan.ts` `nilaiPesanan`, dari LPB Accurate yang dipasangkan `alokasikan`. Tidak pernah disimpan, jadi ikut berubah bila LPB-nya diubah atau dihapus. `nihil` = semua barangnya batal atau tidak disanggupi dan belum ada yang datang; menunggu ditutup orang. Jawaban principal yang baru = seluruh yang akan datang, jadi menggantikan jumlah yang tadinya dibatalkan (nilai lamanya di riwayat). Selisih berhenti ditagih hanya bila pesanannya ditutup beralasan (`selisihTerbuka`). |
| Pasangan LPB | `beli_lpb` | (tanpa baris) otomatis → ditentukan orang ↔ otomatis lagi (`aktif` false) | satu | `pasangLpbBeli`; `pesanan_id` kosong berarti "bukan dari pesanan mana pun". |

### Kas dan Bank

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Konfirmasi saldo | `kas_konfirmasi` | berlaku → dibatalkan (sekali, bernama) | satu | `lib/kas/db.ts` `simpanKonfirmasi`, `batalKonfirmasi` + CHECK (0080). Yang dipakai = konfirmasi terbaru yang belum batal per akun. Saldo buku Accurate tidak pernah menggantikannya; akun yang belum dikonfirmasi disebut, tidak dianggap nol. Lewat 3 hari = perlu dikonfirmasi lagi. Saldo dari berkas ikut batal bila berkasnya dibatalkan. |
| Berkas rekening koran | `mutasi_berkas` | dipakai → dibatalkan (beralasan, sekali) | satu | `lib/kas/mutasi-db.ts` `simpanBerkas`, `batalBerkas`. Berkas yang bertumpuk hanya menambah baris baru (`sidik` unik per akun). Pembatalan melepas pasangan dan mengeluarkan mutasinya dalam satu transaksi. |
| Keadaan mutasi | dihitung saat dibaca | belum teridentifikasi, ada usulan, terpasang | satu | `lib/kas/mutasi.ts` `cocokkan`. Terpasang = jumlah pasangan aktifnya sama dengan nilainya. Nominal yang sama saja, atau nama yang kata khasnya hanya satu, hanya menjadi usulan (Q142). Usulan tanpa dokumen = beberapa dokumen sama kuatnya, Finance memilih sendiri. |
| Pasangan mutasi | `mutasi_pasangan` | aktif → dilepas (sekali) | satu | `pasangkan`, `lepaskan`, `cocokkanOtomatis` di bawah satu kunci; sisa dokumen dihitung ulang, jadi satu dokumen tidak terpakai melebihi nilainya. Yang dilepas petugas tidak dipasang ulang sendiri. Pindah antar rekening memasang dan melepas kedua sisinya sekaligus. |
| Pengeluaran rutin | `kas_rencana.aktif` | aktif ↔ dihentikan | satu | `simpanRencana`; tiap simpan membawa `versi`, sudah berubah = 409. `akun` wajib: yang tanggalnya sudah lewat dihitung sejak rekening itu dikonfirmasi. |

Kekurangan kas, urutan bayar, dan usulan tanggal bayar tidak disimpan: dihitung saat dibaca dari `lib/kas/aturan.ts`. Tidak ada yang mengubah pengajuan pembayaran atau menulis ke Accurate; persetujuannya tetap di Pembayaran dan Finance.

### Dana Marketing dan Profil Principal

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Sumber dana | `dana_sumber.aktif` | dibuka ↔ ditutup | satu | `lib/dana/db.ts` `simpanSumber`; tiap simpan membawa `versi`, sudah berubah = 409. Ditutup hanya bila tidak ada pengajuan yang memakainya; bila pengajuan lain jadi lepas dari penahan bayar, harus penyetuju. Belum mulai, berlaku, hampir berakhir, dan berakhir dihitung dari tanggalnya (`masaDana`), bukan status. |
| Catatan dana | `dana_mutasi` | tercatat → dibatalkan (beralasan, sekali) | satu | `catatMutasi`, `batalMutasi` + CHECK (0081). Satu saldo awal aktif per sumber. Koreksi hanya oleh penyetuju. |
| Pemakaian dana | `dana_kaitan` | dipilih → dilepas (sekali) | satu | `pilihSumber`, `kaitkanOtomatis`. Satu dokumen punya satu sumber aktif (indeks unik). Pengajuan yang sudah dibayar hanya bisa dilepas atau dipindah penyetuju. Dicadangkan dan terpakai diturunkan dari status OFF Program, tidak disimpan. Pemakaian sebelum saldo awal, yang sudah memotong lewat pengajuan lain, atau yang kini milik principal lain tidak dihitung (`Kaitan.abai`). |
| Izin bayar saat dana kurang | `dana_kaitan.izin_*` | belum ada → diizinkan (bernama, beralasan) | satu | `izinkanBayar`, dibaca `periksaBayarDana` di pembayaran OFF Program. Tidak berlaku lagi bila kekurangannya melebihi yang diizinkan. Pengajuan tanpa sumber dana ditahan sampai sumbernya dipilih (`wajibSumber`), tidak bisa diizinkan. |
| Pindah dana | `dana_pindah.status` | menunggu → disetujui / ditolak / batal | satu | `mintaPindah`, `putusPindah` di bawah kunci. Yang meminta tidak bisa menyetujui (dijaga CHECK), saldo sebelum dan sesudah kedua sumber ikut disimpan, dan sumber asal tidak boleh menjadi minus. |
| Laporan saldo principal | `dana_laporan` | dipakai → dihapus dari layar (sekali) | satu | `simpanLaporan`, `batalLaporan`. Barisnya tetap tersimpan. |
| Kesepakatan | `principal_kesepakatan.status` | draf → berlaku → batal; draf → batal | satu | `lib/profil-principal/db.ts` `simpanKesepakatan`, `putusKesepakatan` + CHECK. Isi hanya bisa diubah selama draf. Tiap simpan membawa `versi`. |
| Janji | `principal_kesepakatan.janji[].selesai` | belum ↔ selesai | satu | `tandaiJanji`, hanya pada kesepakatan yang berlaku. Lewat batas waktu dihitung saat dibaca. |

Penilaian principal, kondisi yang perlu ditindak, dan bahan negosiasi tidak disimpan: dihitung saat dibaca dari `lib/profil-principal/aturan.ts`.

### Manajemen

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Pos anggaran | `anggaran.status` | usulan → berlaku / ditolak | satu | `lib/manajemen/db.ts` `usulAnggaran`, `putusAnggaran` + CHECK (0082). Menyetujui usulan sendiri wajib beralasan. Satu pos aktif per tahun, akun, dan divisi (investasi: beserta namanya). |
| Pengajuan anggaran | `anggaran_ajuan.status` | diajukan → disetujui / ditolak / batal; disetujui (pemakaian) → selesai / batal | satu | `ajukan`, `putusAjuan`, `tautkanJurnal`. Melebihi anggaran wajib menulis dampaknya, dan penyetuju mengirim kelebihan yang dilihatnya: sudah berubah = 409. Perubahan nilai dan pemindahan tidak boleh membuat satu bulan di bawah nol. Satu jurnal boleh untuk beberapa pengajuan selama nilainya di akun dan divisi pos itu masih bersisa (investasi hanya satu); yang menutup kurang dari 90% hanya oleh penyetuju, dengan alasan. |
| Keputusan pimpinan | `keputusan.status` | berjalan → berhasil / sebagian / gagal / batal | satu | `simpanKeputusan`, `tutupKeputusan`. Angka saat diputuskan dan saat dievaluasi disimpan server, bukan diketik. |

Kondisi divisi, sisa anggaran, dan penyebab perubahan untung tidak disimpan sebagai status: dihitung saat dibaca dari `lib/manajemen/aturan.ts`.

### Tutup buku dan pemeriksaan

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Masa (bulan, triwulan, tahun) | `tutup_buku_event.jenis` (yang terakhir) | terbuka → diajukan → ditutup; diajukan → terbuka (dikembalikan); ditutup → terbuka (dibuka kembali) | satu | `lib/buku/aturan.ts` `statusMasa`, `lib/buku/db.ts`. Statusnya tidak disimpan sebagai kolom. Mengesahkan pengajuan sendiri harus beralasan. |
| Rancangan jurnal koreksi | `jurnal_rancang.status` | usulan → disetujui / ditolak / batal; disetujui → dibukukan / batal | satu | `lib/buku/db.ts` + CHECK (0083). Dibukukan hanya bila nomor jurnalnya ditemukan di Accurate dan isinya sama. |
| Akun yang diizinkan untuk satu jenis jurnal | `akun_aturan.status` | usulan → berlaku / ditolak | satu | `lib/buku/db.ts` + CHECK (0083). |
| Temuan | `temuan.status` | indikasi → terbukti / bukan; terbukti → dijelaskan; dijelaskan → perbaikan / terbukti; perbaikan → diuji; diuji → selesai / perbaikan | satu | `lib/periksa/aturan.ts` `LANGKAH`, `periksaLangkah`; `lib/periksa/db.ts` `langkahkan`. Penanggung jawab tidak bisa menjalankan langkah pemeriksa pada temuannya sendiri. |
| Sampel dan pemeriksaan | `periksa.status` | rencana → berjalan → selesai / batal; rencana → batal | satu | `lib/periksa/db.ts` `mulaiPeriksa`, `akhiriPeriksa` + CHECK (0083). Selesai hanya bila semua butirnya sudah diisi. |
| Risiko, kewajiban | `risiko.status`, `kewajiban.status` | aktif ⇄ selesai | satu | `lib/periksa/db.ts`. Kewajiban berulang tetap aktif dan pindah ke jatuh tempo berikutnya. |

Hasil syarat tutup buku, keadaan kewajiban, dan tingkat risiko tidak disimpan: dihitung saat dibaca dari `lib/buku/syarat.ts` dan `lib/periksa/aturan.ts`.

### Karyawan dan kehadiran

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Pengajuan (cuti, izin, sakit, lembur, perubahan data, surat) | `hr.ajuan.status` | atasan → hrd → disetujui; atasan / hrd → ditolak; atasan / hrd / disetujui → batal. Lembur: disetujui → dilaporkan → selesai / disetujui | satu | `lib/hr/aturan.ts` `LANGKAH_AJUAN`, `alurAjuan`; `lib/hr/ajuan.ts` `putuskan` + CHECK (0084). Tanpa atasan yang punya akun langsung ke HRD. Memutuskan pengajuan sendiri harus beralasan. Perubahan data yang sudah disetujui tidak bisa dibatalkan karena datanya sudah berubah. |
| Daftar pekerjaan (karyawan masuk, pindah, keluar) | `hr.rangkaian.status` | berjalan → selesai / batal | satu | `lib/hr/rangkaian.ts` + CHECK (0084). Selesai hanya bila semua butirnya sudah diisi; "tidak perlu" harus beralasan. |
| Surat karyawan | `hr.surat.status` | draf → terbit → batal; draf → batal | satu | `lib/hr/surat.ts` + CHECK (0084). Nomor baru dipakai saat diterbitkan, dan isinya tidak berubah lagi sesudah itu. |
| Pengaduan | `hr.aduan.status` | baru → diproses ⇄ selesai | satu | `lib/hr/aduan.ts`. Pelapor yang menambah keterangan membuka lagi pengaduan yang sudah selesai. |

Status kehadiran sehari dan sisa cuti tidak disimpan: dihitung saat dibaca dari `lib/hr/aturan.ts` (`nilaiHari`, `jatahCuti`). Yang hanya punya absen pulang tetap dihitung hadir dan masuk daftar "perlu ditanyakan" (`tanpa_masuk`).

### Gaji

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Gaji satu orang satu periode | `hr.gaji_orang.status` | draf ⇄ diperiksa → disetujui → siap → proses → bank → terbayar; proses / bank → gagal → proses; proses → terbayar | satu | `lib/gaji/aturan.ts` `LANGKAH`, `lib/gaji/periode.ts` `langkahGaji` + CHECK (0085). Sejak disetujui tidak pernah kembali: koreksinya di periode berikutnya. Siap hanya bila hitungan pernah dinyatakan sama dengan hitungan perusahaan. Terbayar wajib bertanggal dan berbukti. |
| Usulan cara hitung dan nilai komponen | `hr.gaji_aturan.status`, `hr.gaji_nilai.status` | usul → sah / tolak / batal | satu | `lib/gaji/komponen.ts` `putusUsul` + CHECK (0085). Hanya yang sah dipakai menghitung. Batal = ditarik penyusun gaji (`gaji.kelola`). |
| Hak insentif lewat gaji | `hr.insentif_hak.status` | gaji → dibayar / lepas | satu | `lib/gaji/insentif.ts`, `lib/gaji/periode.ts` `lunaskanHak` + CHECK (0085). Lepas hanya sebelum gajinya disahkan, lalu haknya kembali ke jalur Insentif Sales. Bila semua bagiannya dibayar, `incentive_payments` ikut lunas. Hitungan yang berubah sesudah dibayar tidak mengubah statusnya: diputuskan sekali sebagai koreksi (`selesaikanSelisih`). |

Keadaan satu periode (`statusPeriode`) dan keadaan insentif yang tampil (`statusHak`) tidak disimpan: dihitung saat dibaca dari `lib/gaji/aturan.ts`.

### Penilaian, rekrutmen, dan pelatihan

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Usulan susunan penilaian dan uraian jabatan | `hr.kinerja_susunan.status`, `hr.uraian_jabatan.status` | usul → sah / tolak / batal | satu | `lib/hr/usulan.ts` `periksaPutusan` + CHECK (0086). Mengesahkan usulan sendiri harus beralasan. Batal = ditarik petugas yang berizin `kelola`. Yang ditolak tetap tampil beserta alasannya sampai ada usulan berikutnya. |
| Penilaian satu orang satu masa | `hr.kinerja_nilai.status` | draf → dikirim → selesai; draf / dikirim → batal | satu | `lib/kinerja/aturan.ts` `LANGKAH_NILAI`, `alurNilai` + CHECK (0086). Selesai hanya bila semua keberatan sudah dijawab dan karyawannya sudah menanggapi, atau sudah lewat `TUNGGU_TANGGAPAN` hari. Sejak dikirim angkanya hanya berubah lewat jawaban keberatan. Pemiliknya tidak bisa menjalankan langkah apa pun. |
| Permintaan karyawan | `hr.butuh.status` | diajukan → disetujui → terpenuhi; diajukan → ditolak; diajukan / disetujui → batal | satu | `lib/rekrutmen/aturan.ts` `LANGKAH_BUTUH`, `alurButuh` + CHECK (0086). Terpenuhi ditulis `terima` saat jumlahnya sudah cukup. Batal ditolak selama masih ada kandidat yang diproses. |
| Kandidat | `hr.kandidat.status`, `hr.kandidat.tahap` | berjalan → diterima / berhenti / mundur; tahap hanya maju satu per satu | satu | `lib/rekrutmen/aturan.ts` `URUTAN`, `alurKandidat` + CHECK (0086). Tidak ada yang gugur otomatis; berhenti wajib beralasan minimal 15 huruf. Diterima hanya lewat `terima`, dalam satu transaksi dengan data karyawannya. |
| Materi pelatihan, per versi | `hr.materi.status` | draf → terbit → diganti / dicabut; draf → dicabut | satu | `lib/pelatihan/db.ts` `putusMateri` + CHECK (0086). Mengesahkan versi baru mengganti versi yang berlaku. |
| Rencana pengembangan | `hr.rencana.status` | berjalan → selesai / batal | satu | `lib/pelatihan/db.ts` `tutupRencana` + CHECK (0086). |

Lulus, perlu diulang, dan lewat batas waktu tidak disimpan: dihitung saat dibaca dari `lib/pelatihan/aturan.ts` (`keadaanBelajar`) memakai jawaban yang tersimpan di `hr.belajar`.

### Alur Kerja

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Versi alur | `alur.status` | draf → ajukan → sah → henti; ajukan → draf (ditarik atau dikembalikan); draf → batal | satu | `lib/alur/aturan.ts` `langkahVersi` (aturannya sama dengan `langkahAturan`), dijalankan `lib/alur/db.ts` + CHECK (0092). Diajukan dan disahkan hanya sesudah percobaannya lolos; pengesahnya bukan penyusunnya. Satu rancangan terbuka per alur (`uq_alur_rancangan`). |
| Pekerjaan | `alur_kerja.status` | jalan → selesai / henti | satu | `lib/alur/kerja.ts` + CHECK (0092). Selesai sendiri saat tidak ada lagi langkah terbuka; dihentikan wajib beralasan. |
| Langkah pekerjaan | `alur_tugas.status` | tunggu → buka → selesai; tunggu / buka → lewat | satu | `lib/alur/aturan.ts` `maju`. Dikerjakan ulang menjadi baris baru dengan `putaran` berikutnya; yang sudah selesai tidak berubah. Hasil yang mengembalikan (`kembaliKe`) selalu membuka putaran berikutnya, juga bila langkah itu baru saja dibetulkan untuk pemeriksa lain. Langkah yang menunggu semua baru `buka` sesudah tidak ada lagi yang menuju ke sana, termasuk yang sedang dibetulkan dan yang harus menyetujui ulang (`menyusul`); yang dihitung hanya hasil terakhir tiap langkah, jadi `lewat` bila sesudah diulang tidak ada lagi yang mengirim ke sana. Langkah perbaikan, yang semua hasilnya mengembalikan, langsung `buka` begitu diminta; langkah yang dikembalikan menunggu perbaikan lain yang pasti sampai ke sana, supaya diulang sekali. Bila arah kembalinya hanya mengikuti urutan tulis (`ikutUrutan`), semua yang masih bisa sampai ke sana ditunggu. Bila tinggal langkah yang saling menunggu, yang hasil pertamanya berujung mengembalikan pekerjaan dibuka lebih dulu, kecuali ada yang pasti menuju ke sana; selebihnya menurut susunannya. Pasangan yang tidak dipastikan susunannya disebutkan di percobaan (`dulu`) dan kepada pengesahnya (`catatanUrutan`). Hasil yang meneruskan sekaligus mengembalikan tidak menunggu pengulangannya. Jumlah putaran tidak dibatasi. |

Belum mulai, berlaku, dan lewat batas waktu tidak disimpan: dihitung saat dibaca.

### Pusat Aturan

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Versi aturan | `aturan.status` | draf → ajukan → sah → henti; ajukan → draf (ditarik atau dikembalikan); draf → batal | satu | `lib/aturan/aturan.ts` `langkahAturan`, dijalankan `lib/aturan/db.ts` + CHECK (0091). Diajukan dan disahkan hanya sesudah percobaannya lolos; pengesahnya bukan penyusunnya, dan penyusun tidak bisa menghentikannya sendiri. Versi yang dihentikan sebelum mulai mengembalikan versi yang dipotongnya. Satu rancangan terbuka per aturan (`uq_aturan_rancangan`). |
| Pengecualian aturan | `aturan_kecuali.status` | usul → sah / tolak; usul / sah → cabut | satu | `putusKecuali`, `cabutKecuali`. Diputuskan orang lain, paling lama setahun, dan berakhir sendiri pada tanggal selesainya. |

Belum mulai, berlaku, dan masa berlakunya selesai tidak disimpan: dihitung saat dibaca (`keadaanAturan`). Yang sedang kena ada di `aturan_kena`: `hilang_pada` kosong berarti masih kena, `ditangani_pada` terisi berarti sudah ditangani.

### Pekerjaan otomatis dan usulan perbaikan

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Usulan perbaikan | `perbaikan.status` | usul → jalan → terap → selesai; selesai → jalan; usul → tolak / gabung / batal | satu | `lib/perbaikan/aturan.ts` `langkahPerbaikan`, dijalankan `lib/perbaikan/db.ts` + CHECK (0090). Diterima wajib berisi penanggung jawab, batas, dan ukuran. Usulan yang digabung menunjuk tujuannya (`gabung_ke`), tidak bertingkat. |
| Hasil perbaikan | `perbaikan.hasil` | terbukti, ulang, kurang (hanya saat `selesai`) | satu | `kurangNilai`: terbukti hanya bila angka sesudahnya membaik dan sebanding. Dikerjakan lagi mengosongkannya; penilaian lamanya tetap di riwayat. |

Keadaan pekerjaan otomatis (gagal, terlambat, dijeda, dimatikan, belum tercatat, berjalan) tidak disimpan: dihitung saat dibaca (`lib/otomatis/aturan.ts` `keadaanKerja`) dari `otomatis_hari` dan `otomatis_atur`.

### Pusat Persetujuan dan rapat

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Bukti putusan | `persetujuan_putus.hasil` | mulai → selesai / gagal | satu | `lib/persetujuan/db.ts` `putus` + CHECK (0089). Status pengajuannya sendiri tetap di tabel bagiannya dan hanya diubah fungsi bagiannya. `mulai` yang tertinggal = hasilnya belum pasti; kiriman dengan id yang sama tidak menjalankannya lagi. |
| Rapat | `rapat.status` | jadwal → terbit / batal | satu | `lib/rapat/db.ts` `terbitkan`, `batalkan` + CHECK (0089). Hanya ketua yang menerbitkan, sesudah waktunya dan isinya lengkap (`kurangTerbit`). Yang terbit tidak berubah lagi. |
| Keputusan rapat | `rapat_keputusan.status` | jalan → lapor → selesai; lapor → jalan; jalan / lapor → batal | satu | `lib/rapat/db.ts` `langkahKeputusan` + CHECK (0089). Baru ada sesudah notulennya terbit. Penanggung jawab melaporkan, ketua atau `rapat.semua` memeriksa. |

Terlambat dan "saatnya dinilai dampaknya" tidak disimpan: dihitung saat dibaca (`keadaanKeputusan`). Pengganti (`persetujuan_wakil`) juga tidak punya status: berlaku atau tidaknya dihitung dari tanggal, pencabutan, dan izin orang yang diwakilinya.

### Pemasok, dokumen, dan pesanan ruangan

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Keadaan pemasok | `pemasok.status` | aktif, evaluasi, terbatas, tahan, mati (bebas berpindah, selain aktif wajib beralasan) | satu | `lib/pemasok/db.ts` `statusPemasok` + CHECK (0088). `tahan` dan `mati` tidak bisa dipilih maupun disetujui di pembelian kantor (`tahanBeli`); `terbatas` selalu ke penyetuju nilai besar (`tingkatSetuju`). Pendaftaran yang ditolak atau dibatalkan menjadi `mati`, dan selama belum pernah disahkan hanya kembali `aktif` lewat pemeriksaan ulang yang disahkan orang lain (`ajukanUlang`, `perluPeriksa`). |
| Usulan pemasok | `pemasok_usul.status` | menunggu → sah / ditolak / batal | satu | `lib/pemasok/aturan.ts` `alurUsul` + CHECK (0088). Paling banyak satu yang menunggu per pemasok dan jenis (indeks unik). Pengusul tidak bisa mengesahkan usulannya sendiri; untuk pendaftaran juga setiap orang yang pernah mengajukannya atau mengubah datanya (`PIHAK`). Baru saat `sah` rekening tertulis di `pemasok_rekening`, atau pemasok digabung. Penggabungan ditolak selama keadaan asalnya lebih ketat dari tujuannya (`lebihKetat`). |
| Dokumen | `dokumen.status` | diterima → berlaku → diganti / berakhir; diterima → ditolak / batal | satu | `lib/dokumen/aturan.ts` `alurDokumen` + CHECK (0088). Satu versi berlaku dan satu yang menunggu per rangkaian (indeks unik). `diganti` hanya ditulis saat versi penggantinya disahkan. Lewat masa berlaku tidak mengubah status: dihitung saat dibaca (`tahapIngat`). |
| Tautan dokumen | dihitung saat dibaca (`dokumen_tautan`) | aktif → lewat, cabut, kunci, atau tutup | satu | `lib/dokumen/aturan.ts` `keadaanTautan`. Dicabut manusia dan 5 kode salah disimpan; lewat waktunya dan dokumen yang tidak boleh keluar lagi (`tolakBagikan`) dihitung, jadi tautan bisa aktif kembali bila kerahasiaannya dibatalkan. Dicabut dan terkunci tidak bisa dibuka lagi. |
| Pesanan ruangan dan barang | `umum_pesan.status` | dipesan → batal / kembali | satu | `lib/umum/tempat.ts` `tutupPesan` + CHECK (0088). Dua pesanan tidak bisa bertumpuk waktunya (`pesan`, di bawah kunci). |

### Urusan umum: permintaan, pembelian, aset, dan perbaikan

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Permintaan kebutuhan | `umum_minta.status` | diajukan → diserahkan → selesai; diajukan → dibeli → diserahkan; diajukan → ditolak / batal | satu | `lib/umum/aturan.ts` `LANGKAH_MINTA`, `alurMinta` + CHECK (0087). `dibeli` dan kembalinya ke `diajukan` hanya ditulis `lib/umum/beli.ts` saat pembeliannya disusun, ditolak, atau dibatalkan. Permintaan aset selesai sendiri begitu penerimanya menekan Terima untuk semua unitnya (`jawabSerah`). |
| Pembelian | `umum_beli.status` | menunggu → disetujui → datang; menunggu → ditolak; menunggu / disetujui → batal; disetujui → menunggu | satu | `lib/umum/aturan.ts` `LANGKAH_BELI`, `alurBeli`, `tingkatSetuju` + CHECK (0087). Kembali ke `menunggu` hanya bila yang datang lebih mahal dari yang disetujui (`datangBeli`). Persetujuan ditolak bila jumlah yang dilihat penyetuju sudah berubah. |
| Penggantian uang karyawan | `umum_ganti.status` | diajukan → dibayar / ditolak | satu | `lib/umum/beli.ts` `putusGanti` + CHECK (0087). Tidak bisa memutuskan uang untuk diri sendiri, dan tidak bisa dibayar selama pembeliannya menunggu disetujui ulang. Catatan kendaraan yang dibatalkan ikut menolak penggantian yang masih diajukan. |
| Catatan kendaraan | `umum_kendaraan.batal_pada` | berlaku → dibatalkan | satu | `lib/umum/kendaraan.ts` `batalCatat` + CHECK (0087). Yang dibatalkan tetap terbaca tetapi tidak dihitung di kilometer, biaya, dan kesiapan. Yang uangnya sudah diganti dan pemeriksaan yang menyatakan tidak layak tidak bisa dibatalkan. |
| Serah terima aset | `umum_pegang.status` | menunggu → diterima / ditolak / batal | satu | `lib/umum/aset.ts` `jawabSerah` + CHECK (0087). Paling banyak satu yang menunggu per aset (indeks unik). Pemegang = serah terima `diterima` yang terakhir. |
| Laporan rusak | `umum_rusak.status` | dilapor → ditangani → selesai → ditutup; selesai → ditangani; dilapor / ditangani → batal | satu | `lib/umum/aturan.ts` `LANGKAH_RUSAK`, `alurRusak` + CHECK (0087). Selesai ditahan selama biaya yang diajukan untuk laporan itu belum datang. |
| Pelepasan aset | `umum_lepas.status` | menunggu → disetujui → selesai; menunggu → ditolak; menunggu / disetujui → batal | satu | `lib/umum/aset.ts` `putusLepas` + CHECK (0087). Selesai menulis kondisi aset `dilepas` atau `hilang`. |
| Hitung aset | `umum_hitung.ditutup_pada` | terbuka → ditutup | satu | `lib/umum/aset.ts` `tutupHitung`. Ditutup hanya bila semua aset sudah ada hasilnya. |

Boleh tidaknya kendaraan dipakai tidak disimpan: dihitung saat dibaca (`lib/umum/kesiapan.ts`) dari kondisi aset, laporan rusak, dan pemeriksaan terakhir. Pengiriman memakai hitungan yang sama saat menyusun dan memberangkatkan perjalanan.

### Kamus KPI

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Pengesahan definisi | `kpi_pengesahan.keputusan` (hanya bertambah) | menunggu → disahkan ↔ ditolak; diturunkan: berubah bila isi definisi tidak sama dengan salinan yang diputus, menunggu lagi bila versinya naik | satu | `lib/kpi/kamus.ts` (`statusDefinisi`, `periksaPengesahan`). Putusan terakhir untuk versi yang berlaku yang menentukan. |

### Pelanggan 360

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Kelompok toko | `toko_grup.keputusan` | (belum ada baris) → satu_toko / beda_toko; boleh diputus ulang | satu | `lib/pelanggan/db.ts` (`putusGrup`, `sahkanCocok`) + CHECK. "Nama berubah" bukan status: dihitung dari `nama_sah` terhadap nama di Accurate setiap dibaca. |
| Catatan toko | `toko_catatan.status` | aktif → ditarik (pembuatnya atau petugas pengesah); tidak dihapus dan tidak diubah | satu | `tambahCatatan`, `tarikCatatan` (UPDATE bersyarat) + CHECK. |
| Kondisi toko | tidak disimpan | berisiko, perhatian, tidak_aktif, berkembang, stabil, kurang | satu | `lib/pelanggan/aturan.ts` (`kondisiToko`), dihitung saat dibuka. |

### SuPer AI

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| SOP | `super_ai_panduan.status` | draf → terbit → dicabut; yang terbit tidak diubah lagi, perbaikan = versi berikutnya | satu | `lib/super-ai/db.ts` (`simpanPanduan`, `putuskanPanduan`) + CHECK + satu draf per kode; mengesahkan perlu waktu simpan draf yang dibaca (409 bila sudah berubah). |
| Laporan jawaban | `super_ai_umpan.status` | tercatat (penilaian saja); menunggu → selesai | satu | `kirimUmpan`, `tutupUmpan` + CHECK. |
| Ingatan | `super_ai_preferensi.status` | aktif ↔ diabaikan; dihapus pemiliknya | satu | `simpanPreferensi`, `hapusPreferensi`; hanya kunci di `periksaPreferensi`. |

### Pusat Barang

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Ganti nama barang | `barang_ganti_nama.status` | usulan → menunggu_stok / ditolak / batal; menunggu_stok → dijalankan / batal; dijalankan → selesai / periksa; periksa → menunggu_stok (nama di Accurate masih lama) / selesai / batal | satu | `lib/pusat-barang/aturan.ts` (`bolehPindahGanti`, `syaratGanti`) + CHECK; ditulis di `lib/pusat-barang/db.ts` di bawah baris terkunci. Penulisan ke Accurate hanya dari menunggu_stok → dijalankan, satu kali per klaim. → selesai selalu dibuktikan nama di Accurate; hasil hanya disimpan oleh pemegang klaimnya (`dijalankan_pada`). |
| Barang sementara | `barang_sementara.status` | menunggu → final (punya kode Accurate) / batal | satu | `putusSementara` + CHECK. |
| Kemasan, katalog, hubungan | `barang_kemasan.status`, `barang_katalog.status`, `barang_relasi.status` | usulan → sah / ditolak; katalog dan hubungan boleh diputus ulang, kemasan tidak | satu | `putusKemasan`, `putusKelompok`, `putusRelasi`; impor hanya memperbarui yang masih usulan. |

### Klaim dan Off-Program Control

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Persetujuan promo | `promo_pengajuan.status` | menunggu_sm → menunggu_accounting → disetujui ↔ dihentikan; menunggu_* → dikembalikan; versi baru menutup yang lama jadi diganti (akhir). Berlaku, menunggu tanggal, dan selesai diturunkan dari periode | satu | `lib/promo-persetujuan.ts` (`ALUR`, `periksaAksi`: pengaju, SM, dan Accounting tiga orang berbeda; `tahapAwal`) + CHECK; tulis di `lib/promo-persetujuan-db.ts` di bawah kunci per principal; uji `lib/promo-persetujuan{,-pg}.test.ts`. |
| Pengajuan OPC | `off_batch.status` + `sm_status`, `claim_status`, `om_status`, `finance_status`, `final_status`, `locked` | lihat `lib/off-program-control/constants.ts` | sebagian | Gerbang server di `lib/off-program-control/workflow.ts` (`canSubmitBatch`, `canReviewSm`, `canReviewClaim`, `canDecideOm`, `canProcessFinancePayment`, `canOpenFinalClaim`). Tulisnya masih baca-lalu-tulis per route. Antrean Klaim di layar memakai `canReviewClaim` yang sama; predikat SM/OM di `lib/opc-ui.ts` masih salinan. |
| Refund OPC | `off_refund.status`, `off_batch.refund_status` | Pending → Verified / Rejected | tersebar | `app/api/off-program-control/**/refund/route.ts`. |
| Tutup periode | `off_period_closure.status` | Terbuka, Ditutup | tersebar | `app/api/off-program-control/periods/route.ts`. |
| Claim Workflow | `claim_workflow.status` | Draft, Ready to Submit, Submitted to Principal, Partially Paid, Paid, Closed (Need Revision, Outstanding, Cancelled tidak punya penulis) | satu | Tidak pernah ditulis langsung: diturunkan dari berkasnya oleh `deriveWorkflowAggregateStatus` (`lib/claim-workflow/submissions.ts`). Ada berkas di principal = Submitted to Principal; dibayar sebagian = Partially Paid; Paid/Closed hanya bila semua berkas begitu; selain itu tahap berkas yang paling tertinggal. |
| Berkas klaim (No Claim) | `claim_submission.status` | Draft → Ready to Submit → Submitted to Principal → Partially Paid / Paid → Closed; Ready to Submit → Draft | satu | Transisi manual: `claimWorkflowTransitions` (`lib/claim-workflow/constants.ts`) lewat `ubahStatusBerkas` (`berkas-db.ts`), semua di bawah kunci baris klaim. Status bayar: `recalcSubmissionPaymentTotals`. Closed: route close. Item, No Claim, dan pajak hanya bisa diubah selagi berkasnya Draft / Need Revision. |
| Pemeriksaan Tax berkas klaim | kejadian di `claim_tax_review` (append-only), tahap diturunkan | tidak perlu; belum dikirim → menunggu → disetujui / dikembalikan; isi berubah = berubah (terkunci, kirim ulang = versi baru) | satu | `lib/claim-workflow/tax.ts` (`tahapTax`, `AKSI_TAX`, `bolehAksiTax`) + unik per versi di DB; tulis di `tax-db.ts` `aksiTax`; uji `lib/claim-workflow/tax{,-pg}.test.ts`. |
| Permintaan klaim SPV | `spv_sales_claim_request.status` | pending, approved, rejected | tersebar | `app/api/insentif-sales/**/requests/route.ts`. |

### Lapangan (Form Kontrol)

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Kunjungan toko | `ao_control_daily.status` + `checkin_at`, `order_dicatat_pada`, baris merchandising, `checkout_at` | not_visited, ordered, not_order, priority (`active` tak pernah ditulis) | tersebar | `lib/form-kontrol/db.ts`. Fase kunjungan tidak disimpan; diturunkan ulang di ±6 tempat. Check-in menulis `not_visited` sampai hasilnya diisi, jadi hitungan "Tidak dikunjungi" dan "Belum ada hasil" memakai `tidakDikunjungi` dan `belumAdaHasil` (`lib/form-kontrol/constants.ts`), bukan statusnya saja (owner 31 Des 2026). Server menolak check-out tanpa check-in (BL-28); langkah lain masih dijaga layar. Akun Sales hanya boleh punya satu kunjungan yang belum check-out sehari: check-in berikutnya 409 `KUNJUNGAN_BELUM_SELESAI` (owner 28 Des 2026). |
| Wizard kunjungan | `Kunjungan.tsx` (`maks`, `lihat`) | langkah 0–5 | sebagian | `visit/[custCode]/langkah.tsx` + turunan di `Kunjungan.tsx`. |
| NOO | `noo_toko.status` | menunggu_spv, menunggu_tax, disetujui, ditolak, terdaftar | satu | `lib/form-kontrol/noo.ts` (`hakNoo`) + CHECK. SPV atau SM di atasnya (KTP wajib dibuka; Admin hanya bisa menolak), lalu Tax (KTP), lalu Admin (`disetujui` = menunggu Admin); tolak dari tiap tahap dicatat di `ditolak_tahap` (owner 29 Des 2026). |
| Pengajuan lokasi | `pengajuan_lokasi.status` | menunggu, disetujui, ditolak | sebagian | `lib/form-kontrol/lokasi-db.ts` + CHECK. |
| Titik toko | `toko_koordinat.status` | fix, validasi | tersebar | 4 penulis, yang terakhir menang. |
| Kunjungan luar rute | `kunjungan_luar_rute.konfirmasi` | menunggu, jks, tidak (+ batal) | sebagian | `lib/form-kontrol/luar-rute.ts` + CHECK. |
| Laporan harian salesman | `salesman_daily_report.submitted_at`, `spv_ack` | belum → terkirim → diketahui SPV | tersebar | `lib/form-kontrol/db.ts`. |
| Retur kunjungan | `retur_kunjungan.status` | diajukan → disetujui · sebagian · ditolak · dibatalkan (akhir) | satu | `lib/form-kontrol/retur-db.ts` (`ajukanRetur` langsung menulis disetujui, sebagian, atau ditolak dari riwayat toko, `diputus_oleh` = sistem; `putuskanRetur`, UPDATE bersyarat status) + CHECK. `diajukan` hanya tersisa pada permintaan sebelum 28 Des 2026. Petugas yang mengajukan tidak bisa memutus. Belum membuat SRB. |
| Stok janggal kunjungan | `stok_toko_kunjungan.maks_bulan`, `cek_hasil` | (kosong = wajar) → menunggu SPV → memang_ada · salah_isi; jumlahnya diganti Sales = menunggu lagi | satu | `lib/form-kontrol/stok-db.ts` (`simpanStokKunjungan`), `lib/form-kontrol/stok-cek-db.ts` (`periksaStok`, UPDATE bersyarat belum diperiksa) + CHECK `stok_toko_kunjungan_cek`. Angka stok dari Sales tidak diubah. |
| Pengganti sementara | `pengganti_kunjungan.sampai`, `dicabut_pada` | terjadwal → berjalan → selesai · dicabut (diturunkan dari tanggal) | satu | `lib/form-kontrol/pengganti-db.ts` (kunci advisori per Sales) + CHECK. |
| Usulan frekuensi | `usulan_frekuensi.putusan` | (belum ada baris) → disetujui · ditolak, sekali per bulan | satu | `lib/kpi-sales-db.ts` (`putuskanFrekuensi`) + UNIQUE. |
| Tinjauan frekuensi | `usulan_frekuensi.diterapkan_pada`, `tinjau_putusan` | hanya usulan disetujui: menunggu_jks → berjalan (JKS berubah, dicatat jadwal malam) → siap (28 hari) → selesai · kembalikan_jks → selesai (JKS kembali). Tahap diturunkan, tidak disimpan | satu | `lib/analisis-sales-db.ts` (`tinjauanFrekuensi`, `putuskanTinjauan` UPDATE bersyarat belum diputus) + CHECK `usulan_frekuensi_tinjau`. JKS tetap diubah Admin di Kontrol JKS. |
| Tugas dan pendampingan Sales | `tindakan_sales.status` | terbuka → dikerjakan (PIC melapor) → selesai (berhasil · belum_berhasil) · terbuka lagi dengan putaran + 1 (dilanjutkan); terbuka/dikerjakan → dibatalkan | satu | `lib/analisis-sales.ts` (`DARI`, `periksaTindakan`) + `lib/tindakan-sales-db.ts` (`ubahTindakan`, UPDATE bersyarat status dan putaran) + CHECK. Satu tindakan berjalan per Sales per temuan (UNIQUE parsial). Yang memutus = atasan dalam cakupannya, bukan Sales. |
| Peluang jual | `peluang_jual.status` | menunggu_bd → diteruskan · dibuang; diteruskan → ditawarkan · ditolak · dibuang; ditawarkan → ditolak; diteruskan/ditawarkan → berhasil (hanya dari faktur) | satu | `lib/form-kontrol/peluang-db.ts` (`DARI`, UPDATE bersyarat) + CHECK. Usulan orang (`pengusul`) lahir sebagai diteruskan bila kelompok toko sah, terdaftar, dan pemilik JKS-nya jelas; selain itu menunggu_bd. Usulan untuk toko yang memang sudah membeli tidak pernah menjadi berhasil. |
| Nota Form Tagihan | `form_tagihan_nota.dibuang_pada`, `kembali_pada` | aktif ↔ dibuang; belum kembali ↔ kembali, hanya sampai hari ini, bukan di form yang disiapkan H-1 (hasil tagih dihitung, tidak disimpan) | satu | `lib/form-kontrol/nota-db.ts` (`AKSI_NOTA_FORM`, `ubahNotaForm`); hasil per nota `hasilNotaForm` (`lib/form-kontrol/nota.ts`). |
| Antrean luring kunjungan (ponsel) | IndexedDB `fk-luring` (`ItemLuring.gagal`) | antre → terkirim (dihapus) · antre → gagal (ditolak server; kiriman sesudahnya kunjungan itu ditahan) → dikirim ke SPV, atau dibuang salesman (hanya hari ini dan tanpa uang) · server galat saat menerima susulan (`SUSULAN_COBA_LAGI`) = dicoba lagi otomatis, hanya kunjungan itu yang ditahan · foto ditolak = menunggu salesman memilih kirim tanpa foto. Tindakannya ada di layar kunjungan dan di Rute (`KunjunganTertahan`, tanggal berapa pun) · lewat hari → langsung jadi kunjungan susulan | satu (pengirim berurutan, `navigator.locks`) | `app/(dashboard)/form-kontrol/luring.ts` (`jalankanAntrean`, `kirimSusulan`, `buangAntreanKunjungan`), `bolehBuangAntrean` di `lib/form-kontrol/susulan.ts`; keadaan layar `terapkanAntrean` (`lib/form-kontrol/luring.ts`). Bukan di server: kunjungan yang belum terkirim hanya ada di ponsel itu. |

### Pemulihan gangguan (P0.5, 23 Des 2026)

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Kunjungan susulan | `kunjungan_susulan.status` | menunggu → disahkan · ditolak (akhir); pengesahan yang sebagian gagal tetap menunggu dan bisa diulang; sesudah uangnya tertulis (`hasil[].ditulis.uang`, dicatat tiap langkah) tidak bisa ditolak | satu | `lib/form-kontrol/susulan-db.ts` (`putuskanSusulan`) + CHECK. Selama putusan dijalankan baris dikunci lewat `dikerjakan_pada` (lepas sendiri sesudah 5 menit), jadi sahkan dan tolak tidak berjalan bersamaan. `versi` = `diterima_pada` yang dilihat SPV. Pemeriksa bukan pengirim. |
| Langkah kunjungan susulan | diturunkan (`nasibLangkah`) dari kiriman terakhir tiap langkah dibanding server | baru · ganti (lebih baru dari server) · uang_saja · sudah_ada (server menang) · beda_uang (ditahan, tidak ditimpa dan tidak dibuang) | satu | `lib/form-kontrol/susulan.ts` (`langkahAkhir`, `rencanaSusulan`). |
| Formulir manual | `dokumen_manual.status` | dicetak → dicatat · batal · rusak · hilang; hilang → dicatat; dicatat ↔ tidak_pasti → sudah_ada · diproses (akhir) | satu | `lib/pemulihan/aturan.ts` (`STATUS_DOKUMEN`, `bolehKe`) + CHECK. Pemeriksa bukan pencatat. |
| Gangguan resmi | `insiden_gangguan.pulih`, `ditutup_pada` | berjalan → pulih → ditutup | satu | `lib/pemulihan/aturan.ts` (`galatTutup`): ditutup hanya bila formulir selesai diperiksa dan kunjungan susulan periodenya diputus. |
| Order saat gangguan | diturunkan (`hitungKontrol`) | terlambat ↔ menunggu pemulihan, sampai gangguannya ditutup | satu | `gangguanOrder` di `lib/pemulihan/aturan.ts`. |

### Order, faktur, kasir, insentif

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Wave rekapan | `wave.status` (pgEnum) | draft, released, confirmed, cancelled | satu | `lib/rekapan-nota/wave-state.ts`. |
| Exception wave | `wave_exception.status` (pgEnum) | open, diabaikan, selesai | tersebar | 2 route; buka-ulang lewat unggah. |
| Barang kurang | `stok_kurang.status` | terbuka, dipenuhi, batal, diganti | satu | `lib/stok/aturan.ts` (`PILIHAN`, `bolehTutup`) + CHECK; penulis tunggal `lib/stok/db.ts`. Butir 17. |
| Barang ditahan | `stok_tahan.dilepas_pada` | aktif, dilepas | satu | `lib/stok/db.ts` (`tambahTahan`, `lepasTahan`) + CHECK. Butir 17. |
| Hari kasir | `kasir_hari_event.jenis` | tutup, kunci, buka | satu | `lib/kasir/rekonsiliasi.ts` (`statusHari`). |
| Bagian penutupan hari | `tutup_hari_event.jenis` (append-only; status = kejadian terakhir + angka hari itu) | selesai, ajukan, setuju, tolak, buka per bagian; tampil belum_mulai, sedang, menunggu, selesai, pengecualian, terkunci, dibuka | satu | `lib/kasir/tutup-hari.ts` (`susunBagian`, `aksiBagian`) + CHECK 0066. |
| Lembar giro | `giro_event.jenis` (append-only; status = lipatan event) | diterima (tanpa event), disetor, cair, ditolak; `batal` mundur satu langkah | satu | `lib/kasir/giro.ts` (`statusGiro`, `aksiSah`, `bolehAksi`) + CHECK. Penulis tunggal `lib/kasir/giro-db.ts` `tandaiGiro` (kunci `kasir:giro`). |
| Baca pelunasan kasir | `kasir_pelunasan_baca.status` | berjalan, lengkap, sebagian, gagal | satu | `lib/kasir/baca-pelunasan.ts` + CHECK + lease 2 menit. |
| Run Laporan Harian | `report_run.status` (+ jam klaim di `note`) | dry_run, sending, sent, failed | satu | `lib/laporan-harian/send-state.ts` (`canClaimReportRun`, `runMacet`, `catatSendingAt`). Run macet > 10 menit bisa diklaim ulang. |
| Penerima Laporan Harian | `report_run_recipient.send_status` | pending, sent, failed, skipped | sebagian | idem. |
| Pembayaran insentif | `incentive_payments.payment_status` | belum, lunas, tunggakan | sebagian | Daftar sah `STATUS_BAYAR_INSENTIF` + `tolakMundurLunas` di `lib/insentif-payment-date.ts`: lunas tidak mundur. Hak yang masuk gaji ditolak di sini (`lib/gaji/jalur.ts`) dan ditandai lunas saat gajinya terbayar. |
| Batch order principal | `principal_order_batch.status`, `principal_order_line.status` | parsed/review/validated; pending/ok/review | tersebar | Status batch tidak dibaca siapa pun (gerbang memakai `validatedAt`). |
| Master Barang | `master_barang.status` + `confirmation_state` | blocked_similarity, draft, review, ready | satu | `lib/master-barang/status.ts` (`MasterStatus`, `tolakNamaMirip` — gerbang upload, simpan kamus, ubah barang, finalisasi). Penulis: `lib/master-barang/service.ts`. Finalisasi juga menunggu konfirmasi `nama` (temuan nama atau kode terhadap form dan Accurate). |

### FastAPI (`python_backend/`)

| Mesin | Disimpan di | Nilai | Aturan | Berkas aturan / catatan |
|---|---|---|---|---|
| Status transfer pembayaran | `payments.json` → `status_pembayaran` | "", Belum Transfer, Sudah Transfer, Ajukan Ulang | tersebar | `routers/payments.py`, `routers/finance.py`, `shared.py`; disalin di `lib/payments-ui.ts`, `lib/finance-ui.ts`. Penulis ketiga (10 Des 2026): sinkron lunas Accurate menutup Belum Transfer/Ajukan Ulang yang sudah diajukan tetapi lunas di Accurate → Sudah Transfer (`shared.py` `terapkan_status_faktur`). |
| Status posting di buku | `payments.json` → `accurate_post_status` | "", posted, failed, skipped, unknown | sebagian | `routers/finance.py`, `shared.py` (`effective_post_status`). Diselaraskan dengan `accurate_write_attempt` hanya oleh peramban. Penutupan lunas Accurate menulis posted + `accurate_post_source` = `lunas_di_accurate`. |
| Status faktur pembelian (LPB) di Accurate | `payments.json` → `accurate_status` | "", lunas, belum_lunas, draf, tidak_ada | satu | `shared.py` `terapkan_status_faktur` (satu-satunya penulis; dari `POST /payments/lpb/status-accurate` dan pemeriksaan langsung cart/create + cart/submit). lunas = kunci di `payment_lock_reason`; mengikuti Accurate (bisa kembali belum_lunas bila pembayarannya dihapus di Accurate). Layar: `lib/payments-ui.ts` `statusRekaman` → "Lunas di Accurate". |
| Pasangan CBD → LPB | `payments.json` → LPB `cbd_submission_id` (+ draf, principal, oleh, kapan); tanda `accurate_cbd` dari keterangan faktur | tanpa tanda, bertanda belum terhubung, terhubung | satu | `POST /payments/cbd/hubungkan` satu-satunya penulis; calon & kelompok di `shared.py` (`calon_lpb_cbd`, `kelompok_cbd`). Terhubung = kunci di `payment_lock_reason`. Layar: `statusRekaman` → `cbd_lepas` / `cbd`. |
| Draf summary promo | `summary_draft.status` | draft, published, withdrawn | sebagian | `summary_library.py`, `summary_store.py`, `summary_review_publish.py`. |
| Order Web Sales | `order_request.status` | pending, pulled, rejected | sebagian | `websales_store.py`. |
| Sambungan Web Sales | `summary_kv` "websales_connection" | on/off | tersebar | `routers/orders.py`. |

### Alur di layar (klien)

Sudah satu variabel status/dialog: Kasir, Finance, Rekapan Nota, Pelunasan (Tinjau/Kirim), `ConfirmDialog`, `useLoad`.
Masih beberapa `useState` terpisah untuk satu alur: `api-wrapper/page.tsx` (Konsol Accurate),
`principal-order/LangkahBatch.tsx`, `summary/Summary.tsx`, `summary/settings/page.tsx`, `payments/Rekaman.tsx`,
`orders/OrderBaru.tsx`, `form-kontrol/tabs/NooFormulir.tsx`.

## Perbaikan perilaku 17 Nov 2026 (disetujui owner)

Delapan celah dari sapuan ini ditutup atas perintah owner. Yang berubah untuk pengguna:

1. **OPC — Klaim hanya meninjau pengajuan yang belum diputuskannya (BL-06).** Dulu `canReviewClaim` hanya memeriksa
   `sm_status`, jadi Klaim bisa mengembalikan atau menyetujui ulang pengajuan yang sudah disetujui OM atau dibayar;
   submit ulang lalu mengosongkan `finance_status` padahal pembayarannya masih ada. Kini server memakai aturan yang
   sama dengan antrean layar (`PREDIKAT.klaimAntrean` memanggil `canReviewClaim`); layar tidak berubah.
2. **Finance — rekaman yang belum pernah diajukan tidak bisa diubah status transfernya.**
   `python_backend/routers/finance.py` `never_submitted`: jalur `no_lpb` menjawab 409, jalur `principle` melewatinya.
   Rekaman lama tanpa `submission_id` tetapi sudah berstatus atau berjam ajuan tetap diproses.
3. **Form Kontrol — check-out ditolak bila toko belum check-in (BL-28).** `saveCheckout` hanya memperbarui baris yang
   `checkin_at`-nya terisi; selain itu 409 `BELUM_CHECKIN` dan pengajuan lokasi tidak ditulis.
4. **Laporan Harian — run macet bisa dikirim ulang (BL-29).** Jam klaim dicatat di `report_run.note`
   (`sending_at:<ISO>`, tanpa migrasi). Run "Mengirim" lebih dari 10 menit sejak klaim = macet: tombol "Kirim ulang…"
   muncul, penerima yang sudah `sent` dilewati, dan dua klaim serentak dibedakan lewat note. Label "Macet" kini
   dihitung dari jam klaim, bukan jam unggah. Akibat yang diterima: satu berkas yang sedang dikirim saat proses mati
   bisa terkirim dua kali.
5. **Insentif — baris lunas tidak bisa dikembalikan ke belum/tunggakan lewat POST/PATCH** (`tolakMundurLunas`, 409).
   Tidak ada layar yang mengirimnya; yang tertutup adalah panggilan API langsung.
6. **Master Barang — simpan Kamus Kode pada master "Nama mirip" ditolak** sampai 3 konfirmasi selesai
   (`lib/master-barang/status.ts` `tolakNamaMirip`: upload, kamus, ubah barang, finalisasi). Tombolnya masih aktif di layar; pesan
   penolakan tampil di dialog. Master yang SUDAH lolos lewat celah ini sebelum perbaikan tidak disentuh — cari dengan
   `status <> 'blocked_similarity' AND (confirmation_state->'similarity'->>'complete') = 'false'`.
7. **Konsol Accurate — halaman terkunci selagi berkas dibaca, dan yang dikirim = yang dikonfirmasi.** Selama membaca:
   Kirim, pilihan endpoint, dan unggah nonaktif. Dialog konfirmasi menyimpan isi dan endpoint; bila salah satunya
   berubah sebelum dikonfirmasi, tidak ada yang dikirim.
8. **Ringkasan `GET /api/form-kontrol/ao-control` tanpa salesman** tidak lagi menghitung "belum dikunjungi" dua kali.
9. **Pembayaran — LPB yang sudah lunas di Accurate tidak bisa diajukan lagi (owner 10 Des 2026).** `payment_lock_reason`
   mengunci rekaman `accurate_status` = lunas; cart/create dan cart/submit juga bertanya LANGSUNG ke Accurate
   (`/api/internal/faktur-pembelian`, Bearer `CRON_SECRET`): lunas = 409 `LUNAS_DI_ACCURATE`, tak terjawab = 424 tanpa
   menulis (fail-closed). Sinkron (`POST /payments/lpb/status-accurate`, tombol "Segarkan status Accurate" atau penjadwal
   `/api/cron/sync-lpb-accurate`) menutup rekaman diajukan yang sudah lunas menjadi Sudah Transfer + nomor pembayaran
   Accurate; rekaman yang belum pernah diajukan tidak diubah statusnya, hanya terkunci. Uji:
   `python_backend/test_lpb_lunas_accurate.py`, `lib/pembayaran/faktur-pembelian.test.ts`.
10. **Pembayaran — LPB tanpa Tanggal setor tidak bisa diajukan (tahap 2, owner 10 Des 2026).** Sinkron yang sama membuat
   rekaman dari Faktur Pembelian `LPB/` yang belum lunas dan belum ada (`shared.py` `buat_lpb_dari_accurate`, `sumber` =
   accurate, `tgl_setor` kosong). cart/create 400 dan cart/submit 400 bila LPB belum punya `tgl_setor`; admin mengonfirmasi
   lewat "Konfirmasi disetor" (`/payments/update` `tgl_setor`, YYYY-MM-DD, kunci BL-05 tetap) atau unggahan Excel yang
   MELENGKAPI rekaman itu (`bisa_dilengkapi_unggahan`; sesudah disetor = duplikat seperti biasa). Layar: `statusRekaman` →
   "Belum disetor" (setelah lunas/transfer/diajukan/ulang). Uji: `python_backend/test_lpb_dari_accurate.py`.
11. **Finance — Purchase Payment hanya dikirim bila faktur bisa dilunasi PENUH dengan benar (tahap 3, owner 10 Des 2026).**
   Dialog "Transfer & posting" membaca sisa tagihan Faktur Pembelian di Accurate (`posting.ts` `bacaRencana` →
   `lib/finance-ui.ts` `rencanaPelunasan`): tiap faktur = bayar + potongan pengajuan (akun 110507 klaim dan/atau 710005
   pembelian, boleh sekaligus; nilainya diisi per jenis di keranjang) + selisih pembulatan ≤ Rp 1.000 (600136). Ditolak tanpa kiriman: faktur tidak ada / sudah lunas,
   pemasok campur atau beda dengan tujuan, cabang campur atau tak terbaca (kiriman wajib `branchId` = cabang fakturnya), jenis potongan kosong atau rinciannya tidak berjumlah sama dengan potongan, lebih bayar > Rp 10.000 per faktur atau > sisa fakturnya (di bawah itu = nilai pelunasan mengikuti sisa faktur, kelebihannya dijurnal otomatis sesudah terposting, debit 210101 utang usaha + pemasok, kredit rekening bank; owner 16–17 Des, butir 13), sisa tak terjelaskan > Rp 1.000, NON_LPB, CBD tanpa LPB terhubung (butir 12),
   nominal SPPD beda dari nilai bayar melebihi pembulatannya (`alasanTransfer`),
   dan sisa yang berubah sejak dialog dibuka (rencana dibaca ulang sebelum langkah tulis pertama). Rute Bank Panin: uang yang ditransfer = nominal
   yang tercetak di SPPD (rupiah bulat per baris surat, `nilai_transfer` dari `/payments/finance/data`), jadi lebih/kurangnya dihitung dari situ;
   Non Panin memakai nilai bayar apa adanya. Server
   (`normalizePurchasePaymentPayload`) hanya menerima diskon ke tiga akun itu, nomor faktur tanpa ganda, dan nilai cek =
   Σ(bayar − diskon) persis sampai 6 desimal (lebih Rp 0,00024 pun ditolak Accurate "Nilai Pembayaran melebihi total pembayaran!", 16 Des); rute posting membaca SENDIRI sisa tagihan Accurate sebelum klaim (`periksaTerhadapSisa`: faktur ada, pemasok
   dan cabang sama, belum lunas, pelunasan ≤ sisa, pembulatan ≤ Rp 1.000) kecuali bila himpunan faktur sudah punya percobaan yang menahan (409
   lama tetap menjawab). Pembagian klaim/pembelian bisa diubah Finance
   (`POST /payments/finance/rinci-potongan`; total, nilai bayar, SPPD tetap) selama belum posted/unknown dan belum Ajukan Ulang.
   "Catat hasil posting" tidak pernah mengirim: hanya mencatat percobaan terposting milik pengajuan yang sama. Uji:
   `lib/finance-ui.test.ts`, `lib/accurate-write-attempt.test.ts`, `python_backend/test_pelunasan_otomatis.py`,
   `python_backend/test_sppd_docx_print.py` (nilai_transfer = angka di surat), `tests/fiori-finance.spec.ts`.
12. **CBD (bayar di muka) dihubungkan ke LPB yang datang kemudian (owner 16 Des 2026).** Finance (`finance.update`) atau admin pengelola
   SPPD (`payments.update`) memilih LPB milik satu pengajuan CBD: satu CBD → satu atau beberapa LPB, satu LPB hanya satu CBD, satu pemasok.
   LPB terhubung terkunci di Pembayaran dan tidak tampil sendiri di Finance. LPB yang keterangan fakturnya di Accurate memuat "CBD …"
   ditolak cart/create dan cart/submit (409 `LPB_BERTANDA_CBD`, dibaca langsung) sampai dihubungkan. Yang terlanjur diajukan sebelum ditandai juga tidak bisa dibayar:
   layar Finance dan rute posting (`periksaTerhadapSisa`, keterangan dibaca langsung) menolaknya kecuali dari pengajuan CBD; jalannya
   dikembalikan ke Pembayaran lalu dihubungkan. Alur CBD: diajukan → "Tandai sudah
   ditransfer" (tanggal + bukti, `accurate_post_status` = skipped) → hubungkan → Transfer & posting. Posting memakai jalur butir 11 dengan
   semua penjaganya; `lib/finance-ui.ts` `bagiCbd` membagi transfer ke sisa LPB: LPB = transfer + potongan, kurang ≤ Rp 1.000 untuk
   seluruh CBD (600136), lebih hanya pembulatan rupiah (< Rp 1 per LPB; sengaja tidak ikut Rp 10.000 butir 11), selain itu DITAHAN (tidak ada pelunasan sebagian). Finance boleh mengisi total potongan CBD
   (klaim/pembelian). Tanggal di Accurate = LPB terakhir bila lebih baru dari transfer; tanggal transfer di keterangan ("CBD TGL …").
   CBD yang sudah ditransfer atau masih terhubung tidak bisa "Ajukan Ulang" (409); hubungan terkunci bila posted/unknown. Dilunasi manual
   di Accurate: sinkron menutup CBD-nya bila semua LPB terhubung lunas dan nilainya sudah menutup transfer. Uji:
   `python_backend/test_cbd_hubung_lpb.py`, `lib/finance-ui.test.ts`, `tests/fiori-finance.spec.ts`, `tests/fiori-pembayaran.spec.ts`.
13. **Jurnal Umum kelebihan bayar — satu per Purchase Payment (owner 16–17 Des 2026).** Kelebihan transfer disimpan di percobaan
   pembayaran sejak klaim (`accurate_write_attempt.outcome.lebih_bayar`, ≤ Rp 10.000 × jumlah faktur). Sesudah pembayaran `posted`,
   `POST /api/finance/jurnal-lebih-bayar` membuat jurnalnya sebagai percobaan sendiri (operation `journal-voucher/lebih-bayar`, subjek =
   database + nomor pembayaran). Keadaan: belum (null) → sending → posted | unknown. Nomor jurnal tetap `LB.<nomor pembayaran>` dan dicari
   di Accurate sebelum setiap kiriman: ada = posted tanpa kiriman; unknown/basi dan tidak ada = `resolved_absent` (dibaca server, bukan
   atestasi orang) lalu dikirim ulang; posted tetapi hilang di Accurate = tidak dibuat ulang. Token tanpa izin jurnal = tanpa klaim
   (`izin_jurnal`); pembayarannya tetap terposting dan tombol "Buat Jurnal Umum…" muncul. Pembayaran yang diposting sebelum fitur ini
   tidak punya catatan lebih_bayar, jadi tidak pernah dijurnal otomatis. Uji: `lib/jurnal-lebih-bayar.test.ts`,
   `lib/accurate-write-attempt.test.ts` (Postgres), `tests/fiori-finance.spec.ts`.
14. **Pemeriksaan Tax dan jalan per berkas di Claim Workflow (owner 6 Nov dan 24 Des 2026; Q236, Q237).** Berkas ber-PPN/PPh dikirim Claim ke
   Tax; dokumen, Siap dikirim, dan pengiriman berkas itu ditolak (409 `CLAIM_TAX_BELUM_DISETUJUI`) sampai disetujui. Persetujuan mengikat
   sidik isi (pihak, item, DPP, tarif, nilai PPN/PPh, nilai klaim): isi berubah = tahap "berubah", PDF dihapus, kirim ulang sebagai versi baru;
   versi lama tetap terbaca. Tax menyetujui isi yang dilihatnya; isi yang sudah berubah = 409 `CLAIM_TAX_BERUBAH`. Mengembalikan wajib catatan.
   Berkas yang pernah dikirim tetap wajib Tax walau pajaknya dinolkan, dan aturan itu ikut itemnya bila dipindah atau digabung. Yang memutus hanya
   pemegang `claim_workflow.tax_review` yang bukan Admin, bukan pengelola klaim, bukan pengirim, dan bukan pengubah pajak berkas itu.
   Status, kunci edit, dokumen, dan pembayaran kini per berkas: satu berkas tertinggal di Draf tidak menahan berkas lain. Berkas yang sudah Siap
   dikirim atau terkirim tidak ditahan Tax, tetapi pengiriman tetap menuntut No Claim dan tiga PDF. No Claim berganti hanya melepas PDF, bukan persetujuan. PDF gabungan dirakit saat diunduh; rute
   pembuat PDF satu per satu dihapus. Uji: `lib/claim-workflow/tax.test.ts`, `lib/claim-workflow/tax-pg.test.ts` (Postgres),
   `lib/claim-workflow-ui.test.ts`, `lib/route-lock-order.test.ts`, `tests/fiori-claim.spec.ts`.
15. **Pengiriman: empat status yang berdiri sendiri (owner Q174–Q190, Q1071, Q1074, Q1075; 24 Des 2026).** Aturan murni `lib/pengiriman/aturan.ts`,
   tulis `lib/pengiriman/db.ts` (baris perjalanan dikunci `FOR UPDATE` lebih dulu, lalu notanya), tabel 0068.
   - Perjalanan (`kirim_perjalanan.status`): `disusun` → `berangkat` → `kembali` → `ditutup`; `dibatalkan` hanya dari `disusun`. Muatan dibekukan saat berangkat.
   - Hasil kirim (`kirim_nota.hasil`): `menunggu` → `diterima` | `sebagian` | `gagal`. Laporan membawa `kiriman` (id dari ponsel): kiriman ulang = jawaban yang sama,
     tidak dobel. Petugas bisa membatalkan hasil dengan alasan selama perjalanan belum ditutup, uangnya belum diterima Kasir, dan notanya belum diterima Incaso; kirim ulang laporan yang sudah dibatalkan tidak mencatatnya lagi. Satu faktur hanya punya satu nota `aktif`; yang gagal dimuat ulang sebagai nota baru.
   - Nota asli (`kirim_nota.nota`): `dibawa` ↔ `ditahan_toko` | `hilang` → `kembali` (Gudang) → `incaso` (Incaso, orang lain; hanya nota yang diterima toko penuh atau sebagian).
     Laporan driver hanya mengisi nota yang masih `dibawa`, jadi laporan yang terlambat tidak menimpa catatan gudang.
   - COD (`cod_nominal`, `cod_kasir_*`): dicatat driver → diterima Kasir (orang lain). Tidak membuat pelunasan dan tidak masuk Penutupan Hari Kasir.
   - Tutup perjalanan hanya bila `halanganTutup` kosong (hasil, hitungan barang kembali, nota, COD, SRB tanpa catatan pengambilan, retur belum diperiksa). SRB hanya ikut perjalanan selama masih ada barang yang belum diambil; sesudah kembali, yang tidak jadi diambil dilepas petugas, dan SRB yang sisanya ditutup Admin lepas sendiri bila perjalanan itu belum mengambil apa pun darinya; pengecualian butuh penanggung jawab dan alasan, dan tetap tercatat.
   Uji: `lib/pengiriman/aturan.test.ts`, `lib/pengiriman/pengiriman-pg.test.ts`, `tests/fiori-pengiriman.spec.ts`.
16. **Retur dan SRB (owner Q983, Q1016, Q1076–Q1079; 24 Des 2026).** Aturan murni `lib/retur/aturan.ts`, tulis `lib/retur/db.ts`.
   - Permintaan (`retur_kunjungan.status`), owner 28 Des 2026: langsung `disetujui` | `sebagian` | `ditolak` oleh sistem saat diajukan, tanpa pemeriksaan Admin. Sisa = pernah diambil − sudah diretur − masih
     diproses, per toko, divisi, dan barang (`lib/retur/sisa.ts`, bahan `lib/retur/sisa-db.ts`). Cukup = `disetujui` dengan faktur asal terlama yang masih bersisa (salah kirim/order: terbaru), tanpa menampilkan
     riwayatnya ke Sales. Kurang = `sebagian`, atau `ditolak` bila sisanya nol, dengan kalimat `kalimatSisa` serta faktur dan returnya (diskon dan keterangan ikut) langsung tampil.
   - Riwayat toko yang belum selesai dibaca dari Accurate (`riwayatBelum`: ada retur yang belum terbaca, atau barangnya kurang padahal masih ada faktur yang belum terbaca) = 409 `RIWAYAT_BELUM_LENGKAP` tanpa baris;
     Sales mengajukan ulang, dan yang sudah terbaca tidak dibaca lagi. Toko tidak pernah ditolak karena data kita belum lengkap.
   - Keputusan sistem boleh dibatalkan Sales, atau ditolak Admin dengan alasan, selama belum masuk SRB. Admin tetap yang menerbitkan SRB; barang yang pernah ditolaknya untuk toko itu diberi keterangan
     (`hitung.ditolak`), tidak ditahan. Permintaan `diajukan` dari sebelum 28 Des 2026 masih diputus Admin sekali (faktur asal, atau alasan ≥ 10 huruf). Permintaan berjalan dan kuncinya dihitung per toko (kode dasar),
     bukan per bentuk kode. Hitungan saat diajukan tersimpan di `retur_kunjungan.hitung` (barang yang cukup hanya membawa faktur asalnya).
   - Riwayat sebelum Accurate (`riwayat_lama`, 0079; owner 26 Des 2026): pembelian dan retur sistem lama per toko dan barang Accurate, ikut menambah "pernah diambil" dan "sudah diretur". Barang lama dipasangkan ke kode Accurate terbaru
     menurut namanya; yang tidak ada di Accurate tidak ikut. Tabelnya diisi sekali dari luar aplikasi dan hanya dibaca. Faktur bernomor lama (urutan 4 angka) di Accurate hanya saldo awal piutang tanpa barang, jadi tidak dihitung sebagai faktur yang belum terbaca.
   - SRB (`srb.status`): `terbit` → `selesai` | `dibatalkan` (hanya bila belum ada yang diambil). Lewat masa berlaku dihitung dari tanggal, tidak disimpan. Satu SRB = satu toko, satu divisi, satu Sales.
   - Pengambilan (`srb_ambil`): boleh bertahap, tidak pernah melebihi jumlah disetujui, `kiriman` unik; diperiksa gudang oleh orang yang bukan pengambilnya dan bukan driver perjalanannya. SRB `selesai` sendiri saat semua barang diambil dan diperiksa, atau sisanya ditutup beralasan.
   - Accurate: **tidak ada yang ditulis**. `srb.retur_accurate` diisi manusia sesudah dokumennya dibuat; diterima hanya bila retur itu ada di data kita, milik toko dan divisi yang sama, dan belum dipakai SRB lain. Selisih pemeriksaan wajib keputusan tertulis.
   `tahapRetur` = satu-satunya kalimat tahap yang dilihat Sales. Uji: `lib/pengiriman/pengiriman-pg.test.ts`, `lib/form-kontrol/stok-pg.test.ts`, `tests/fiori-retur.spec.ts`.
17. **Stok yang bisa dipesan (owner Q168, Q169, Q326, Q1023, Q1064, Q1065; 24 Des 2026).** Aturan murni `lib/stok/aturan.ts`, tulis `lib/stok/db.ts`.
   - Alokasi order tidak disimpan sebagai status: dihitung saat dibaca dari Sales Order Accurate yang belum difakturkan (`stok_so`), Order Sales yang belum ditarik, Order Masuk, dan Antrean Faktur.
     Berhenti sendiri saat difakturkan (stok Accurate sudah turun) atau `MASA_HARI` = 14 hari sesudah tanggal ordernya.
   - Pelepasan (`stok_lepas.aktif`): benar = order itu berhenti mengurangi stok, salah = mengurangi lagi. Bolak-balik, selalu beralasan; ordernya sendiri tidak berubah.
     Permintaan yang belum menjadi order tidak bisa dilepas karena nomornya akan berganti.
   - Barang ditahan (`stok_tahan`): aktif → dilepas, sekali, beralasan; berhenti sendiri lewat tanggal `sampai`. Baris tidak pernah dihapus.
   - Barang kurang (`stok_kurang.status`): `terbuka` → `dipenuhi` | `batal`, sekali. Pilihan "diganti barang lain" langsung `diganti` dan pilihan "sisanya batal" langsung `batal`. Satu isian formulir per toko = satu `kunci`, jadi kiriman ulang tidak dobel. `order_ref` kosong = tanpa order atau hasil kirimnya belum pasti; hanya catatan itu yang diganti seluruhnya oleh kiriman ulang isian yang sama. Yang sudah bernomor order atau sudah ditutup petugas tidak diganti.
     Yang menutup: pemegang `stok.atur`, pemegang `order.edit`, atau orang yang mencatatnya.
   - Barang kosong (`stok_kosong`): paling banyak satu rentang terbuka per barang; ditutup saat stoknya terisi lagi.
   Stok TIDAK memblokir order di server: layar meminta keputusan, dan stok yang gagal dibaca tidak menahan order. Uji: `lib/stok/*.test.ts`, `tests/fiori-stok.spec.ts`.
18. **Pemeriksaan kredit (owner Q1025, Q1037, Q1038, Q1061-Q1063; 24 Des 2026).** Aturan murni `lib/kredit/aturan.ts`, tulis `lib/kredit/db.ts`, tabel 0070.
   - Pengajuan (`kredit_periksa.status`): `sudah_bayar` mulai di `bukti` (Admin Collection) → `verifikasi` (Kasir, Incaso, atau Finance) → `putusan` (Credit Control); bukti yang tidak cocok
     langsung ke `putusan`. `lintas` dan `batas` mulai di `putusan`. Akhirnya `diteruskan` | `ditahan` | `pengecualian`, atau `batal` oleh pengajunya selama belum diputus. `ditahan` masih bisa diputus ulang.
   - Pengaju, pemeriksa bukti, verifikator, dan pemutus adalah orang yang berbeda. Tiap langkah menambah satu baris `kredit_periksa_jejak`; tidak ada yang dihapus.
   - Tunggakan di divisi lain hanya peringatan. Yang menahan faktur adalah pengajuan yang masih `bukti`, `verifikasi`, `putusan`, atau `ditahan`: `invoice_outbox.tahan_kredit` benar, dan klaim pengirim
     melewatinya. Pengajuan, putusan, dan pengantrean bergiliran lewat satu kunci (`KUNCI_KREDIT`), jadi order yang diajukan sebelum masuk antrean ikut tertahan. Yang sedang dikirim tidak ditarik kembali.
   - `lintas` hanya boleh ditahan dengan menuliskan kebijakan perusahaannya, dan tidak bisa diberi pengecualian karena ordernya memenuhi batas divisinya sendiri.
   - Tiap tindakan membawa `versi` = langkah terakhir yang dilihat di layar; sudah ada langkah baru = 409 `SUDAH_BERUBAH`, jadi putusan orang lain tidak tertimpa.
   - Mengajukan ditolak (409 `BELUM_ADA_PEMERIKSA`) bila langkah yang tersisa tidak bisa diisi orang yang berbeda-beda selain pengajunya, jadi order yang ditahan selalu punya yang memutus.
   - Pengecualian = nominal (tidak kurang dari nilai order yang sedang antre) + tanggal akhir (paling lama 30 hari) + alasan. Tanggalnya mengikat batas toko di Accurate, bukan order yang sudah dilepas. Aplikasi tidak mengubah batas di Accurate; keadaannya (belum dibuka, berlaku, harus dikembalikan, selesai) dibaca dari salinan pelanggan.
   Uji: `lib/kredit/*.test.ts`, `lib/invoice-sender.test.ts`, `tests/fiori-kredit.spec.ts`.

19. **Perbaikan audit (25 Des 2026).**
   - Pembayaran: Ajukan ditolak 409 `REKAMAN_BERUBAH` bila rekaman berubah selama Accurate dicek; draf tetap ada, tidak ada yang ditulis.
   - Insentif (`incentive_payments`): nominal baris yang sudah `lunas` tidak bisa ditimpa lewat POST (409). Perubahan nominal baris yang belum lunas dicatat `ubah_nominal`.
   - OPC: refund, verifikasi final, dan pengajuan baru masing-masing satu transaksi; refund dan verifikasi final di bawah kunci baris `off_batch`. Verifikasi final pada
     batch yang sudah selesai = 409. Nomor surat yang sudah dipakai = 409 `NOMOR_DIPAKAI` (belum tersimpan). `off_batch.refund_status` hanya menghitung refund `Verified`.
   - Klaim: jawaban pembayaran yang putus (0/5xx) = belum pasti; riwayat dimuat ulang sebelum boleh mencoba lagi. Batas klaim lewat mulai 00.00 WITA hari berikutnya.
   - Pemulihan, Kasus, SuPer AI, dan kelompok toko menulis riwayatnya di transaksi yang sama dengan perubahannya (`lib/pemulihan/jejak.ts`).
   - Kasir: keterangan "belum pasti" baru bisa ditutup sesudah pemeriksaan ke Accurate berhasil.
   - Konsol: baris yang nasibnya tidak pasti tidak pernah dikirim ulang otomatis.
   - Order: pemeriksa order kembar melihat order toko itu milik petugas mana pun; yang bukan miliknya disebut tanpa nomor dan nama.
   - Aturan promo: baris yang sama persis, satuan yang tidak dikenal, dan potongan per satuan lain ditahan sampai dibetulkan.

Belum terbukti dengan dijalankan (tidak ada Postgres lokal, tidak diuji di peramban): gerbang server butir 1, 3, 4, 5
dan layar butir 4, 7 dibuktikan lewat baca kode, tsc, dan tes fungsi pure (`lib/mesin-status.test.ts`); butir 2
lewat `python_backend/test_finance_bl49.py`.

Sisa yang diketahui: `Kunjungan.tsx` masih memuat catatan varian BL-28 lama; check-in ulang sesudah check-out masih
menimpa `checkin_at`; layar OPC lain (`smAntrean`, `omAntrean`) masih punya predikat sendiri yang lebih ketat dari server.
