/*
 * Tujuan: Aturan Pemeriksaan (owner Q587-Q633): daftar pemeriksaan otomatis beserta kemungkinan penjelasan yang sah, urutan status temuan dan siapa yang boleh memindahkannya, izin yang sebaiknya tidak dipegang satu orang, serta nilai risiko.
 *   Hasil pemeriksaan otomatis selalu berupa hal yang perlu diperiksa, tidak pernah menyatakan seseorang bersalah (Q611, Q612). Bagian yang diperiksa tidak bisa menutup temuannya sendiri (Q593).
 * Caller: ./uji, ./db, ./lihat, app/(dashboard)/pemeriksaan, lib/rbac, db/schema (tipe). Uji: ./aturan.test.ts. Dependensi: tidak ada (aman untuk klien).
 * Main Functions: langkahTemuan, periksaLangkah, izinBertabrakan, skor, tingkatRisiko, jatuhTempoBerikut, keadaanKewajiban. Side Effects: tidak ada.
 */
export const IZIN_PERIKSA = { lihat: "periksa.lihat", catat: "periksa.catat", tanggapi: "periksa.tanggapi", rahasia: "periksa.rahasia", atur: "periksa.atur" } as const;
export const IZIN_PERIKSA_SEMUA: readonly string[] = [IZIN_PERIKSA.lihat, IZIN_PERIKSA.catat, IZIN_PERIKSA.tanggapi, IZIN_PERIKSA.rahasia, IZIN_PERIKSA.atur];

// ---------------------------------------------------------------- pemeriksaan otomatis (Q588, Q599-Q611)
type AturanUji = { nama: string; bagian: string; /** Kenapa muncul. */ kenapa: string; /** Penjelasan yang wajar. */ sah: string; /** Cara memastikannya. */ cara: string; batas?: { nama: string; awal: number; maks: number; uang?: boolean } };
export const UJI = {
    bayar_sama: { nama: "Pembayaran ke pemasok yang sama dengan nilai yang sama", bagian: "Finance", kenapa: "Dua pembayaran atau lebih ke satu pemasok bernilai sama persis dalam waktu berdekatan, dan belum semuanya terhubung ke LPB yang berbeda.", sah: "Dua LPB memang bisa bernilai sama, atau satu tagihan dibayar bertahap.", cara: "Cocokkan tiap pembayaran dengan LPB dan bukti transfernya di Accurate.", batas: { nama: "Jarak paling jauh antarpembayaran (hari)", awal: 45, maks: 365 } },
    lpb_ganda: { nama: "Satu LPB di beberapa pengajuan pembayaran", bagian: "Finance", kenapa: "Nomor LPB yang sama ada di lebih dari satu pengajuan pembayaran.", sah: "Pengajuan pertama dikembalikan lalu dibuat ulang, atau LPB dibayar sebagian.", cara: "Buka semua pengajuannya di Pembayaran, lalu pastikan hanya satu yang ditransfer untuk nilai yang sama." },
    tanggal_depan: { nama: "Dokumen bertanggal sesudah hari ini", bagian: "Finance", kenapa: "Dokumen di Accurate bertanggal yang belum terjadi, jadi piutang, utang, atau kas hari ini belum memperhitungkannya.", sah: "Giro mundur memang dicatat pada tanggal cairnya.", cara: "Bandingkan tanggalnya dengan bukti bayar. Bila salah ketik, betulkan di Accurate." },
    tanggal_mundur: { nama: "Dokumen yang baru dicatat jauh sesudah tanggalnya", bagian: "Accounting", kenapa: "Dokumen dibuat di Accurate lama sesudah tanggal yang tertulis di dalamnya, jadi mengubah angka bulan yang sudah lewat.", sah: "Dokumen asli terlambat sampai, atau pembetulan yang sudah disetujui.", cara: "Tanyakan alasan terlambatnya dan lihat dokumen aslinya.", batas: { nama: "Terlambat paling sedikit (hari)", awal: 30, maks: 365 } },
    jurnal: { nama: "Jurnal yang dibuat sendiri dan perlu dilihat", bagian: "Accounting", kenapa: "Jurnalnya punya tanda yang tidak biasa: keterangan kurang jelas, akun yang jarang dipakai, atau mengubah kas, penjualan, piutang, atau utang tanpa dokumennya.", sah: "Pembetulan akhir bulan sering memakai akun yang jarang dipakai.", cara: "Baca keterangannya, lalu minta bukti pendukungnya ke Accounting." },
    ubah_tutup: { nama: "Jurnal berubah sesudah bulannya ditutup", bagian: "Accounting", kenapa: "Ada jurnal yang masuk, berubah, pindah tanggal, atau hilang di bulan yang sudah disahkan.", sah: "Harga pokok dihitung ulang oleh Accurate, atau pembetulan yang sudah disetujui.", cara: "Buka Tutup Buku, bagian Sesudah ditutup, untuk bulan itu." },
    faktur_nol: { nama: "Faktur penjualan bernilai nol", bagian: "Penjualan", kenapa: "Faktur dibuat tanpa nilai, jadi barang keluar tanpa tagihan.", sah: "Barang bonus atau penggantian barang rusak bisa ditulis dengan nilai nol.", cara: "Cocokkan dengan program promo atau persetujuan penggantiannya." },
    retur_tinggi: { nama: "Toko dengan retur jauh di atas biasanya", bagian: "Penjualan", kenapa: "Nilai retur toko ini dibanding penjualannya selama 90 hari melewati batas.", sah: "Barang ditarik principal, program tukar barang, atau produk yang masa jualnya pendek.", cara: "Lihat barang dan alasan returnya, lalu bandingkan dengan jadwal bonus dan program di toko itu.", batas: { nama: "Retur dibanding penjualan paling sedikit (persen)", awal: 50, maks: 100 } },
    stok_minus: { nama: "Stok di bawah nol", bagian: "Gudang", kenapa: "Accurate mencatat barang yang keluar lebih banyak daripada yang pernah masuk.", sah: "Faktur dibuat sebelum LPB-nya dicatat.", cara: "Hitung barangnya, lalu cari LPB atau pindah gudang yang belum dicatat." },
    stok_nonaktif: { nama: "Barang nonaktif yang masih berstok", bagian: "Gudang", kenapa: "Barang sudah dinonaktifkan di Accurate, tetapi stoknya belum habis, jadi tidak bisa dijual.", sah: "Menunggu ditarik principal atau dimusnahkan.", cara: "Pastikan barangnya masih ada, lalu putuskan dijual, dikembalikan, atau dihapus dari stok." },
    sesuai_besar: { nama: "Penyesuaian persediaan bernilai besar", bagian: "Gudang", kenapa: "Stok diubah lewat penyesuaian dengan nilai di atas batas.", sah: "Hasil hitung stok yang sudah disetujui, atau penggantian kode barang.", cara: "Minta berita acara hitung stok dan siapa yang menyetujuinya.", batas: { nama: "Nilai paling sedikit", awal: 5_000_000, maks: 1e12, uang: true } },
    lintas_divisi: { nama: "Pembayaran di divisi yang berbeda dengan fakturnya", bagian: "Finance", kenapa: "Faktur pembeliannya milik satu divisi, tetapi pembayarannya dicatat di divisi lain.", sah: "Pembayaran gabungan beberapa divisi, atau dibayar lewat kantor pusat.", cara: "Periksa dokumen persetujuan dan alasan pembebanannya." },
    kredit_toko: { nama: "Toko yang saldonya lebih bayar", bagian: "Incaso", kenapa: "Pembayaran atau retur toko ini lebih besar daripada fakturnya, jadi uangnya belum dipakai ke faktur mana pun.", sah: "Retur menunggu dipotongkan ke faktur berikutnya.", cara: "Pastikan pembayarannya masuk ke toko yang benar, lalu potongkan ke faktur yang belum lunas.", batas: { nama: "Lebih bayar paling sedikit", awal: 1_000_000, maks: 1e12, uang: true } },
    pelunasan_hilang: { nama: "Pelunasan toko yang tidak terlihat di Accurate", bagian: "Incaso", kenapa: "Pelunasannya sudah dikirim dari aplikasi ini, tetapi tidak terlihat di Accurate dan fakturnya masih bersisa. Tokonya jadi tampak belum membayar.", sah: "Pelunasannya dicatat langsung di Accurate dengan tanggal atau nilai lain.", cara: "Cari penerimaannya di Accurate menurut toko, lalu cocokkan uangnya dengan mutasi bank. Catat lagi lewat Pelunasan hanya bila di Accurate memang tidak ada." },
    selisih_kasir: { nama: "Selisih setoran yang lama belum selesai", bagian: "Incaso", kenapa: "Selisih antara setoran dan pelunasan belum dijelaskan melewati batas hari.", sah: "Menunggu bukti dari toko atau bank.", cara: "Buka catatan selisihnya di Kasir dan hubungi penanggung jawabnya.", batas: { nama: "Umur paling sedikit (hari)", awal: 7, maks: 365 } },
    biaya_naik: { nama: "Biaya jauh di atas kebiasaan", bagian: "Accounting", kenapa: "Biaya satu akun di satu divisi bulan lalu melewati dua kali rata-rata tiga bulan sebelumnya.", sah: "Pembayaran tahunan, tagihan beberapa bulan sekaligus, atau kegiatan khusus.", cara: "Lihat jurnalnya di Manajemen, lalu cocokkan dengan bukti dan anggarannya.", batas: { nama: "Kenaikan paling sedikit", awal: 5_000_000, maks: 1e12, uang: true } },
    izin_ganda: { nama: "Satu akun memegang izin yang sebaiknya terpisah", bagian: "IT Support", kenapa: "Akun ini bisa mengusulkan dan menyetujui, atau mencatat dan memeriksa, pekerjaan yang sama.", sah: "Orangnya terbatas, dan atasan mengawasinya langsung.", cara: "Pisahkan izinnya di Izin Grup, atau tulis siapa yang mengawasi." },
    izin_sendiri: { nama: "Izin diubah oleh pemiliknya sendiri", bagian: "IT Support", kenapa: "Seseorang mengubah grup atau izin untuk akunnya sendiri.", sah: "Satu-satunya Admin yang sedang bertugas.", cara: "Tanyakan kebutuhannya dan minta persetujuan atasannya." },
    akun_diam: { nama: "Akun aktif yang lama tidak dipakai", bagian: "IT Support", kenapa: "Akun masih bisa masuk, tetapi tidak pernah dipakai selama melewati batas hari.", sah: "Cuti panjang, akun cadangan, atau pemiliknya keluar lewat tombol Keluar sehingga catatan masuknya tidak tersimpan.", cara: "Tanyakan ke atasannya apakah orangnya masih bertugas. Bila tidak, nonaktifkan akunnya.", batas: { nama: "Tidak dipakai paling sedikit (hari)", awal: 60, maks: 365 } },
    pengecualian: { nama: "Sering memakai pengecualian", bagian: "Finance", kenapa: "Satu akun berkali-kali melewati penjagaan kiriman ganda dalam 30 hari.", sah: "Gangguan Accurate membuat kiriman harus diulang.", cara: "Baca alasan tiap pengecualian, lalu cocokkan dengan dokumennya di Accurate.", batas: { nama: "Dipakai paling sedikit (kali)", awal: 5, maks: 1000 } },
} as const satisfies Record<string, AturanUji>;
export type KunciUji = keyof typeof UJI;
export const UJI_SAH = Object.keys(UJI) as KunciUji[];
export const batasUji = (k: KunciUji): AturanUji["batas"] => (UJI[k] as AturanUji).batas;
export type Hasil = { kunci: string; judul: string; rincian: string; nilai: number | null; tanggal: string; tautan: string | null; sidik: string };
export const PUTUSAN = { sah: "Transaksinya sah", input: "Salah input, sudah dibetulkan", sistem: "Kesalahan sistem", pengecualian: "Pengecualian resmi", dokumen: "Dokumennya kurang, sudah dilengkapi", temuan: "Dijadikan temuan" } as const;
export type Putusan = keyof typeof PUTUSAN;

// ---------------------------------------------------------------- temuan (Q592-Q595, Q626)
export type StatusTemuan = "indikasi" | "terbukti" | "dijelaskan" | "perbaikan" | "diuji" | "selesai" | "bukan";
export const STATUS_TEMUAN: Record<StatusTemuan, { label: string; tone: "neu" | "warn" | "info" | "pos" | "neg"; /** Siapa yang ditunggu. */ giliran: "pemeriksa" | "bagian" | null }> = {
    indikasi: { label: "Masih indikasi", tone: "neu", giliran: "pemeriksa" }, terbukti: { label: "Terbukti, menunggu penjelasan", tone: "neg", giliran: "bagian" }, dijelaskan: { label: "Sudah dijelaskan, menunggu keputusan", tone: "info", giliran: "pemeriksa" },
    perbaikan: { label: "Sedang diperbaiki", tone: "warn", giliran: "bagian" }, diuji: { label: "Menunggu diperiksa ulang", tone: "info", giliran: "pemeriksa" }, selesai: { label: "Selesai", tone: "pos", giliran: null }, bukan: { label: "Bukan masalah", tone: "neu", giliran: null },
};
export const TERBUKA_TEMUAN: readonly StatusTemuan[] = ["indikasi", "terbukti", "dijelaskan", "perbaikan", "diuji"];
export type LangkahTemuan = "buktikan" | "bukan" | "jelaskan" | "terima" | "kembalikan" | "perbaiki" | "tutup" | "ulang";
type AturanLangkah = { label: string; dari: StatusTemuan; ke: StatusTemuan; oleh: "pemeriksa" | "bagian"; tulis: string };
export const LANGKAH: Record<LangkahTemuan, AturanLangkah> = {
    buktikan: { label: "Nyatakan terbukti", dari: "indikasi", ke: "terbukti", oleh: "pemeriksa", tulis: "Apa yang ditemukan dan buktinya" }, bukan: { label: "Tutup, bukan masalah", dari: "indikasi", ke: "bukan", oleh: "pemeriksa", tulis: "Kenapa ini bukan masalah" },
    jelaskan: { label: "Kirim penjelasan", dari: "terbukti", ke: "dijelaskan", oleh: "bagian", tulis: "Penyebabnya dan rencana perbaikan" }, terima: { label: "Terima rencananya", dari: "dijelaskan", ke: "perbaikan", oleh: "pemeriksa", tulis: "Yang harus dikerjakan" },
    kembalikan: { label: "Minta dijelaskan lagi", dari: "dijelaskan", ke: "terbukti", oleh: "pemeriksa", tulis: "Yang masih kurang" }, perbaiki: { label: "Perbaikan sudah selesai", dari: "perbaikan", ke: "diuji", oleh: "bagian", tulis: "Yang sudah dikerjakan" },
    tutup: { label: "Tutup temuan", dari: "diuji", ke: "selesai", oleh: "pemeriksa", tulis: "Hasil pemeriksaan ulang" }, ulang: { label: "Belum beres, perbaiki lagi", dari: "diuji", ke: "perbaikan", oleh: "pemeriksa", tulis: "Yang belum beres" },
};
export type AktorTemuan = { id: string; catat: boolean; tanggapi: boolean };
export type TemuanAksi = { status: StatusTemuan; picId: string | null; /** Temuannya tentang akun yang sedang membuka. */ diri: boolean };
/** null = boleh. Penanggung jawab temuan dan orang yang menjadi pokoknya tidak boleh menjalankan langkah pemeriksa untuk temuan itu, walau ia juga pemeriksa. */
export function periksaLangkah(t: TemuanAksi, l: LangkahTemuan, a: AktorTemuan): string | null {
    const x = LANGKAH[l];
    if (x.dari !== t.status) return "Status temuan ini sudah berubah. Muat ulang layar.";
    if (x.oleh === "bagian") return t.picId === a.id ? null : "Hanya penanggung jawab temuan ini yang bisa menjawabnya.";
    if (!a.catat) return "Langkah ini hanya untuk pemeriksa.";
    return t.diri ? "Temuan ini tentang akun Anda sendiri, jadi pemeriksa lain yang memutuskannya." : t.picId === a.id ? "Anda penanggung jawab temuan ini, jadi pemeriksa lain yang memutuskannya." : null;
}
export const langkahTemuan = (t: TemuanAksi, a: AktorTemuan) => (Object.keys(LANGKAH) as LangkahTemuan[]).filter((l) => periksaLangkah(t, l, a) === null);
/** Nama tiap catatan di riwayat temuan. */
export const NAMA_KEJADIAN: Record<string, string> = { buat: "Temuan dibuat", ubah: "Diubah", catatan: "Catatan", kaitkan: "Hasil lain dikaitkan", ...Object.fromEntries((Object.keys(LANGKAH) as LangkahTemuan[]).map((l) => [l, LANGKAH[l].label])) };
export const BAGIAN_PERIKSA = ["Accounting", "Finance", "Incaso", "Penjualan", "Promo", "Gudang", "Pembelian", "Distribusi", "HRD", "IT Support"] as const;
/** Nilai yang dipisah supaya satu masalah tidak dihitung berulang (Q626, Q629). */
export const NILAI_TEMUAN = { transaksi: "Nilai transaksinya", selisih: "Selisih yang ditemukan", kemungkinan: "Kemungkinan rugi", terbukti: "Rugi yang terbukti", kembali: "Sudah kembali" } as const;
export type NilaiTemuan = Record<keyof typeof NILAI_TEMUAN, number | null>;

// ---------------------------------------------------------------- izin yang sebaiknya terpisah (Q596)
export const PASANGAN_IZIN: readonly { nama: string; a: readonly string[]; b: readonly string[] }[] = [
    { nama: "Membuat dan mentransfer pembayaran", a: ["payments.create", "payments.submit"], b: ["finance.transfer", "finance.post_accurate"] },
    { nama: "Menerima setoran dan mengirim pelunasan", a: ["kasir.catat"], b: ["pelunasan.kirim"] },
    { nama: "Mencatat dan membuka lagi hari Kasir", a: ["kasir.catat"], b: ["kasir.buka"] },
    { nama: "Mencatat dan menyetujui Dana Marketing", a: ["dana.catat"], b: ["dana.setuju"] },
    { nama: "Mengusulkan dan menyetujui anggaran", a: ["manajemen.catat"], b: ["manajemen.setuju"] },
    { nama: "Menghitung dan menyetujui selisih stok", a: ["gudang.catat", "gudang.atur"], b: ["gudang.setuju"] },
    { nama: "Memesan dan menerima barang", a: ["pembelian.catat"], b: ["gudang.catat"] },
    { nama: "Mengajukan dan mengesahkan tutup buku", a: ["buku.catat"], b: ["buku.setuju"] },
    { nama: "Memeriksa bukti dan memutus kredit", a: ["kredit.periksa_bukti"], b: ["kredit.putus"] },
    { nama: "Mengerjakan uang dan memeriksanya", a: ["finance.transfer", "kasir.catat", "pelunasan.kirim", "payments.create"], b: ["periksa.catat"] },
];
export const izinBertabrakan = (izin: ReadonlySet<string>) => PASANGAN_IZIN.filter((p) => p.a.some((k) => izin.has(k)) && p.b.some((k) => izin.has(k))).map((p) => p.nama);

// ---------------------------------------------------------------- risiko (Q614-Q618) dan kewajiban (Q621)
export const KATEGORI_RISIKO = ["Keuangan", "Penjualan", "Principal", "Persediaan", "Distribusi", "Karyawan", "Teknologi", "Kepatuhan", "Operasional", "Strategis"] as const;
export const PELUANG = ["Hampir tidak mungkin", "Jarang", "Mungkin", "Sering", "Hampir pasti"] as const, DAMPAK = ["Sangat kecil", "Kecil", "Sedang", "Besar", "Sangat besar"] as const;
export const skor = (peluang: number, dampak: number) => peluang * dampak;
export function tingkatRisiko(n: number): { label: string; tone: "pos" | "warn" | "neg" } { return n >= 15 ? { label: "Tinggi", tone: "neg" } : n >= 8 ? { label: "Sedang", tone: "warn" } : { label: "Rendah", tone: "pos" }; }
/** Ukuran yang dihitung dari data; risiko boleh memakai salah satunya dengan batas yang ditetapkan manajemen. */
export const UKURAN_RISIKO = {
    piutang_lewat: { nama: "Piutang yang lewat jatuh tempo", satuan: "persen", ket: "dari seluruh piutang toko" }, toko_besar: { nama: "Piutang sepuluh toko terbesar", satuan: "persen", ket: "dari seluruh piutang toko" }, divisi_besar: { nama: "Penjualan dari satu divisi terbesar", satuan: "persen", ket: "dari penjualan 90 hari" },
    pemasok_besar: { nama: "Pembelian dari satu pemasok terbesar", satuan: "persen", ket: "dari pembelian 90 hari" }, retur: { nama: "Retur dibanding penjualan", satuan: "persen", ket: "30 hari terakhir" }, stok_kosong: { nama: "Barang yang stoknya kosong", satuan: "barang", ket: "saat ini" }, temuan_lewat: { nama: "Temuan yang lewat target", satuan: "temuan", ket: "saat ini" },
} as const;
export type UkuranRisiko = keyof typeof UKURAN_RISIKO;
export const KATEGORI_KEWAJIBAN = ["Pajak", "Dokumen perusahaan", "Ketenagakerjaan", "Kontrak", "Kendaraan", "Principal", "Pemeriksaan", "Prosedur kerja"] as const;
export const ULANG = { tidak: "Sekali saja", bulan: "Tiap bulan", triwulan: "Tiap triwulan", tahun: "Tiap tahun" } as const;
export type Ulang = keyof typeof ULANG;
/** Tanggal berikutnya; tanggal 31 mengikuti hari terakhir bulannya. */
export function jatuhTempoBerikut(t: string, ulang: Ulang): string | null {
    const n = { tidak: 0, bulan: 1, triwulan: 3, tahun: 12 }[ulang];
    if (!n) return null;
    const i = Number(t.slice(0, 4)) * 12 + Number(t.slice(5, 7)) - 1 + n, y = Math.floor(i / 12), m = (i % 12) + 1, akhir = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${y}-${String(m).padStart(2, "0")}-${String(Math.min(Number(t.slice(8)), akhir)).padStart(2, "0")}`;
}
export function keadaanKewajiban(jatuhTempo: string, ingatHari: number, hariIni: string): "lewat" | "dekat" | "aman" {
    const sisa = Math.round((Date.parse(jatuhTempo) - Date.parse(hariIni)) / 86_400_000);
    return sisa < 0 ? "lewat" : sisa <= ingatHari ? "dekat" : "aman";
}

// ---------------------------------------------------------------- sampel dan pemeriksaan mendadak (Q589-Q591)
export const JENIS_PERIKSA = { sampel: "Sampel transaksi", mendadak: "Pemeriksaan mendadak", rutin: "Pemeriksaan rutin" } as const;
export type JenisPeriksa = keyof typeof JENIS_PERIKSA;
export type StatusPeriksa = "rencana" | "berjalan" | "selesai" | "batal";
export const STATUS_PERIKSA: Record<StatusPeriksa, { label: string; tone: "neu" | "info" | "pos" }> = { rencana: { label: "Direncanakan", tone: "neu" }, berjalan: { label: "Sedang diperiksa", tone: "info" }, selesai: { label: "Selesai", tone: "pos" }, batal: { label: "Dibatalkan", tone: "neu" } };
export const SUMBER_SAMPEL = { faktur: "Faktur penjualan", retur: "Retur penjualan", terima: "Pelunasan toko", bayar: "Pembayaran ke pemasok", tangan: "Jurnal yang dibuat sendiri", sesuai: "Penyesuaian persediaan", beban: "Pengeluaran" } as const;
export type SumberSampel = keyof typeof SUMBER_SAMPEL;
/** Urutannya = urutan mengisi sampel. */
export const CARA_SAMPEL = { besar: "Nilainya paling besar", perlu: "Ada hasil pemeriksaan otomatisnya", belum: "Belum pernah diperiksa, dipilih acak", acak: "Dipilih acak" } as const;
export type CaraSampel = keyof typeof CARA_SAMPEL;
export const MAKS_SAMPEL = 50;
export const CONTOH_MENDADAK = ["Hitung uang di kas fisik", "Hitung stok barang tertentu", "Nota yang belum kembali", "Dokumen pembayaran", "Bukti program OFF", "Kendaraan dan BBM"] as const;
