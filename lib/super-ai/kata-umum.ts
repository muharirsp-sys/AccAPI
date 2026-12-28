/*
 * Tujuan: Kata umum bahasa Indonesia yang boleh keluar ke penyedia AI (./samar). Bukan nama orang, toko, merek, atau tempat: kata yang juga lazim menjadi nama toko
 *   ("jaya", "maju", "makmur", "sinar", "berkah", "abadi", "baru", "indah") sengaja TIDAK ada, jadi nama toko tidak bisa terbaca utuh.
 * Caller: ./samar. Dependensi: tidak ada. Main Functions: KATA_UMUM, LAZIM_NAMA. Side Effects: tidak ada.
 */
/** Tetap disamarkan walaupun muncul di teks aplikasi: sering menjadi bagian nama toko. */
export const LAZIM_NAMA: readonly string[] = "abadi agung aneka anugerah baru berkah bersama cahaya central fajar harapan indah jaya karya lancar maju makmur mandiri mulia murah perkasa pusat putra ramai rejeki rezeki sari sejahtera sentosa sinar subur sukses sumber surya terang tunggal utama utara selatan timur barat".split(" ");
export const KATA_UMUM: readonly string[] = `
ada adalah agar akan akhir aku alasan alur anda antara apa apakah arti atas atau awal bagaimana bagi bahwa banyak batal batas bawah beda belum benar berapa berbeda berikut berikutnya berlaku bermasalah
bersama besar besok betul bila bisa boleh bukan buat bulan bulanan butuh cara cari catat catatan cek contoh cocok cukup daftar dalam dan dapat dari data dengan di dibayar dibuat dicari dikerjakan
dikirim dilakukan dimana diproses disetujui ditahan ditolak dokumen dua dulu gagal ganti gimana hanya harga hari harian harus hasil hilang ingin ini isi itu jadi jadwal jam jangan jawab jelaskan jika jumlah
juga jumlahnya kadang kalau kami kamu kapan karena kata ke keliru kemarin kembali kenapa kepada kerja keterangan ketika kirim kita kode kok kurang lagi lain lalu lama langkah langsung lebih lewat lihat
masalah masih masuk mana manual mau melihat membuat memakai membayar mencari mengapa mengirim menjadi menunggu menurut minggu minta mohon muncul mulai nilai nomor oleh pada pagi pakai paling panduan
pasti per perlu pernah pertama persen pilih proses punya rencana ringkas ringkasan rusak saja salah sama sampai sangat satu saya sebab sebagai sebaiknya sebelum sedang sekarang selesai selisih semua
seperti sering setelah setiap siang siapa siapkan simpan sisa sore status sudah supaya surat tadi tanya tanyakan tahap tahu tahun tanggal tanpa tapi telat tenggat terakhir terlambat terlalu ternyata tersebut tertahan tertinggal
tetap tiap tiga tidak tolong total tunggu turun naik ubah uang umur unggah unduh untuk urutan waktu yaitu yang
accurate admin akses akun alamat antrean aplikasi atasan bagian bank barang batch biaya bonus brosur cabang diskon divisi ekspor excel faktur finance foto fakturist gudang impor incaso insentif invoice
izin jatuh tempo kantor karton kasir kasus kemasan klaim kredit kunjungan laporan limit login lunas menu merek mapping nota nominal omzet order outlet pajak pcs pelanggan pelunasan pembayaran pembelian
penagihan penerimaan pengajuan penjualan periode persetujuan piutang potongan principal produk program promo rekening rekonsiliasi retur rute salesman sales satuan setoran sinkron sistem stok supervisor
tagihan target toko transaksi transfer tunai validasi verifikasi giro bayar kunjungi tawarkan ditawarkan sku halaman tombol layar kolom baris berkas file sop prosedur aturan kebijakan
`.trim().split(/\s+/);
