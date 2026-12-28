/*
 * Tujuan: Daftar pekerjaan yang berjalan sendiri (owner Q834-Q843): gunanya, jadwalnya, tingkat risikonya, boleh dijeda atau tidak, dan kapan ia disebut terlambat.
 * Caller: ./catat, ./db, app/(dashboard)/otomatis. Uji: ./aturan.test.ts. Dependensi: lib/hr/aturan (geser). Main Functions: KERJA, keadaanKerja, harusSejak. Side Effects: tidak ada.
 */
import { geser } from "@/lib/hr/aturan";

export const IZIN_OTOMATIS = { lihat: "otomatis.view", atur: "otomatis.atur" } as const;
export const IZIN_OTOMATIS_SEMUA: readonly string[] = Object.values(IZIN_OTOMATIS);
export const RISIKO = {
    rendah: ["Rendah", "Membaca, menghitung, atau membersihkan. Berjalan sendiri."],
    internal: ["Internal", "Membuat tugas atau laporan di dalam aplikasi. Berjalan menurut aturan yang sudah disahkan."],
    menengah: ["Menengah", "Mengirim laporan atau data ke luar perusahaan."],
    tinggi: ["Tinggi", "Mengubah data di Accurate atau di sistem principal."],
} as const;
export type Risiko = keyof typeof RISIKO;
/** `dari`..`sampai` = jam WITA pekerjaan itu berjalan (5.25 = 05.15); `longgar` = menit yang masih wajar sejak terakhir berjalan. `minggu: false` = libur hari Minggu. */
export type Waktu = { dari: number; sampai: number; longgar: number; minggu?: false };
export type Kerja = { nama: string; guna: string; jadwal: string; risiko: Risiko; jeda?: true; tautan?: string; waktu: Waktu };
const seharian = (longgar: number): Waktu => ({ dari: 0, sampai: 24, longgar }), pada = (jam: number, longgar = 180): Waktu => ({ dari: jam, sampai: jam, longgar }), siang = (longgar: number, minggu?: false): Waktu => ({ dari: 7, sampai: 21, longgar, ...(minggu === false && { minggu }) });

/** Kunci tersimpan di otomatis_hari dan otomatis_atur: jangan diganti namanya. */
export const KERJA = {
    sinkron: { nama: "Salin data Accurate", guna: "Menyalin pelanggan, barang, faktur, retur, dan pelunasan dari Accurate.", jadwal: "05.15, 11.15, 17.15, dan 23.15", risiko: "rendah", waktu: seharian(540) },
    tambal: { nama: "Lengkapi faktur yang baru masuk", guna: "Mengambil faktur yang kabarnya sudah tiba dari Accurate tetapi isinya belum tersimpan.", jadwal: "Tiap menit", risiko: "rendah", waktu: seharian(30) },
    cocok: { nama: "Cocokkan dengan Accurate", guna: "Membuang faktur yang sudah dihapus di Accurate, menyamakan sisa tagihan, dan membandingkan jumlah dokumen.", jadwal: "05.00 dan 14.00", risiko: "rendah", waktu: { dari: 5, sampai: 14, longgar: 600 } },
    webhook: { nama: "Perpanjang kabar langsung dari Accurate", guna: "Menjaga supaya Accurate tetap mengabari aplikasi tiap ada perubahan.", jadwal: "04.00", risiko: "rendah", waktu: pada(4) },
    riwayat: { nama: "Salin riwayat penjualan", guna: "Menyiapkan riwayat penjualan yang dipakai pencarian faktur dan pajak.", jadwal: "05.45, 11.45, 17.45, dan 23.45", risiko: "rendah", waktu: seharian(540) },
    harga: { nama: "Baca harga jual barang", guna: "Menyalin harga jual dan satuan barang dari Accurate.", jadwal: "05.30", risiko: "rendah", waktu: pada(5.5, 240) },
    kasir: { nama: "Baca pelunasan untuk Kasir", guna: "Membaca pelunasan di Accurate supaya setoran Kasir bisa dicocokkan.", jadwal: "Tiap 15 menit, 07.00 sampai 21.00, Senin sampai Sabtu", risiko: "rendah", tautan: "/kasir", waktu: siang(60, false) },
    limit: { nama: "Pulihkan limit pelanggan", guna: "Mengembalikan limit piutang pelanggan yang tertimpa impor, menurut aturan yang sudah ditetapkan.", jadwal: "Tiap 15 menit, 07.00 sampai 21.00", risiko: "tinggi", waktu: siang(60) },
    dome: { nama: "Robot Heinz", guna: "Meneruskan order Heinz dari Dome dan mengantrekan fakturnya.", jadwal: "Tiap 10 menit, 07.00 sampai 21.00", risiko: "tinggi", jeda: true, tautan: "/principal-order/robot-heinz", waktu: siang(60) },
    abcpi: { nama: "Laporan harian ABCPI", guna: "Mengunggah laporan penjualan dan stok ABCPI, lalu mengirim emailnya.", jadwal: "20.00, diulang 21.00 dan 22.00 bila gagal", risiko: "menengah", jeda: true, waktu: pada(20) },
    enigma: { nama: "Laporan harian Enesis", guna: "Mengunggah laporan Enesis ke portalnya.", jadwal: "20.30, diulang 21.30 dan 22.30 bila gagal", risiko: "menengah", jeda: true, waktu: pada(20.5) },
    puratos: { nama: "Laporan harian Puratos", guna: "Mengirim berkas penjualan dan stok Puratos hari sebelumnya.", jadwal: "10.00, diulang 11.00 dan 12.00 bila gagal", risiko: "menengah", jeda: true, waktu: pada(10) },
    unitama: { nama: "Periksa laporan Unitama", guna: "Mengingatkan bila laporan Unitama kemarin belum terkirim.", jadwal: "12.30", risiko: "internal", jeda: true, waktu: pada(12.5) },
    ringkasan: { nama: "Ringkasan WhatsApp", guna: "Mengirim ringkasan kunjungan ke grup tiap tim.", jadwal: "16.30, Senin sampai Sabtu", risiko: "menengah", jeda: true, waktu: { ...pada(16.5), minggu: false } },
    omzet: { nama: "Hitung penjualan", guna: "Menghitung ulang penjualan tiap kali ada faktur atau retur yang berubah.", jadwal: "Tiap 5 menit", risiko: "rendah", waktu: seharian(40) },
    super: { nama: "Hitung Item Super", guna: "Menghitung daftar Item Super dan mencatat rencana kunjungan hari sebelumnya.", jadwal: "01.00", risiko: "rendah", waktu: pada(1, 240) },
    kasus: { nama: "Periksa sebab kasus", guna: "Mencari masalah yang harus dikerjakan, membuat kasusnya, dan menutup yang sudah beres.", jadwal: "Tiap 5 menit, 07.00 sampai 21.00", risiko: "internal", tautan: "/kasus", waktu: siang(40) },
    barang: { nama: "Ganti nama barang", guna: "Mengganti nama barang yang sudah disahkan begitu stok kemasan lamanya habis.", jadwal: "Tiap 30 menit", risiko: "tinggi", tautan: "/pusat-barang", waktu: seharian(100) },
    stok: { nama: "Cocokkan order yang belum difakturkan", guna: "Membaca Sales Order yang masih terbuka supaya stok yang bisa dipesan benar.", jadwal: "Tiap 10 menit, dibaca ulang tiap 3 jam", risiko: "rendah", tautan: "/stok", waktu: seharian(60) },
    gudang: { nama: "Cocokkan gudang", guna: "Menyamakan letak, tanggal kedaluwarsa, barang datang, dan pindah gudang dengan Accurate.", jadwal: "Tiap 10 menit, dibaca ulang tiap 3 jam", risiko: "rendah", tautan: "/gudang", waktu: seharian(60) },
    kas: { nama: "Siapkan Kas dan Bank", guna: "Membaca saldo, utang, dan pembayaran, lalu menghitung perkiraan penerimaan.", jadwal: "Tiap 10 menit", risiko: "rendah", tautan: "/kas-bank", waktu: seharian(60) },
    dana: { nama: "Siapkan Dana Marketing", guna: "Membaca potongan pembayaran pemasok dan kwitansi promo toko.", jadwal: "Tiap 10 menit", risiko: "rendah", tautan: "/dana-marketing", waktu: seharian(60) },
    laba: { nama: "Siapkan laporan laba", guna: "Membaca jurnal Accurate, lalu menghitung laba dan perkiraan penjualan.", jadwal: "Tiap 10 menit", risiko: "rendah", tautan: "/manajemen", waktu: seharian(90) },
    buku: { nama: "Siapkan tutup buku", guna: "Menyimpan saldo akun tiap malam dan mencari jurnal yang berubah.", jadwal: "Tiap 10 menit", risiko: "rendah", tautan: "/tutup-buku", waktu: seharian(90) },
    periksa: { nama: "Pemeriksaan otomatis", guna: "Memeriksa semua transaksi menurut daftar pemeriksaan.", jadwal: "Tiap 3 jam", risiko: "internal", tautan: "/pemeriksaan", waktu: seharian(90) },
    aturan: { nama: "Jalankan aturan usaha", guna: "Mencari data yang kena aturan yang sudah disahkan, lalu memberi tahu atau memberi tugas.", jadwal: "Tiap jam", risiko: "internal", tautan: "/aturan", waktu: seharian(150) },
    foto: { nama: "Bersihkan foto lama", guna: "Menghapus foto kunjungan dan pengiriman yang sudah lewat masa simpannya. Foto bukti yang masih dipakai tidak ikut.", jadwal: "02.30", risiko: "rendah", waktu: pada(2.5) },
    berkas: { nama: "Bersihkan berkas sementara", guna: "Menghapus berkas hasil olahan yang bisa dibuat ulang.", jadwal: "03.00", risiko: "rendah", waktu: pada(3) },
} as const satisfies Record<string, Kerja>;
export type KodeKerja = keyof typeof KERJA;
export const KERJA_SAH = Object.keys(KERJA) as KodeKerja[];
export const kodeKerja = (v: unknown): KodeKerja | null => KERJA_SAH.find((k) => k === v) ?? null;
export const kerja = (k: KodeKerja): Kerja => KERJA[k];
/** Berjalan di server dan tidak melapor ke aplikasi, jadi hanya disebut keberadaannya. */
export const DI_SERVER: readonly { nama: string; guna: string; jadwal: string }[] = [
    { nama: "Cadangan data", guna: "Menyimpan salinan seluruh data. Kegagalannya dikirim lewat email.", jadwal: "Tiap malam, ditambah salinan cepat tiap 15 menit" },
    { nama: "Pantau aplikasi", guna: "Memeriksa apakah aplikasi bisa dibuka dan kabar dari Accurate masih datang. Gangguannya dikirim lewat email.", jadwal: "Tiap 5 menit" },
    { nama: "Tutup limit toko yang lewat jatuh tempo", guna: "Mengubah limit toko di Accurate menurut umur piutangnya.", jadwal: "Tiap 15 menit, 07.00 sampai 21.00" },
    { nama: "Periksa pembelian yang sudah lunas", guna: "Menandai pengajuan pembayaran yang fakturnya sudah lunas di Accurate. Hasilnya tampil di layar Pembayaran.", jadwal: "Tiap 30 menit, 07.00 sampai 21.00" },
];

export const JEDA_HARI = 30, ALASAN_MIN = 5;
/** Kalau pekerjaannya sehat, jalan terakhirnya tidak lebih tua dari waktu ini. */
export function harusSejak(w: Waktu, kini: Date): Date {
    const JAM = 3_600_000, WITA = 8 * JAM, hari0 = Math.floor((kini.getTime() + WITA) / 86_400_000) * 86_400_000 - WITA, longgar = w.longgar * 60_000;
    for (let n = 0; n < 8; n++) {
        const h = hari0 - n * 86_400_000;
        if (w.minggu === false && new Date(h + WITA).getUTCDay() === 0) continue;
        if (kini.getTime() > h + w.dari * JAM + longgar) return new Date(Math.min(kini.getTime(), h + w.sampai * JAM) - longgar);
    }
    return new Date(0);
}
export type CatatanHari = { berhasil: number; gagal: number; dijeda: number };
export type KeadaanKerja = "jeda" | "gagal" | "telat" | "mati" | "belum" | "sehat";
export const KEADAAN: Record<KeadaanKerja, string> = { gagal: "Gagal", telat: "Terlambat", jeda: "Dijeda", mati: "Dimatikan", belum: "Belum tercatat", sehat: "Berjalan" };
/**
 * `sejak` = catatan pertama dari pekerjaan mana pun: yang belum pernah tercatat padahal jadwalnya sudah lewat sejak itu juga terlambat. Gagal = yang terakhir berjalan gagal, dan tetap gagal sampai ada yang berhasil. Terlambat = tidak berjalan padahal
 * seharusnya: pekerjaan yang mati tidak pernah mencatat kegagalan. `dijedaPada` = terakhir dipanggil tetapi dilewati, `mati` = sebabnya sakelarnya sendiri, bukan jeda dari layar; dua-duanya tidak menutupi pekerjaan yang sesudah itu tidak dipanggil lagi.
 */
export function keadaanKerja(k: Kerja, x: { berhasilPada: string | null; gagalPada: string | null; dijedaPada: string | null; mati: boolean; jeda: boolean; sejak: string | null }, kini: Date): KeadaanKerja {
    if (x.jeda) return "jeda";
    const [b, g, d] = [x.berhasilPada, x.gagalPada, x.dijedaPada].map((t) => Date.parse(t ?? "") || 0), harus = harusSejak(k.waktu, kini).getTime();
    const akhir = Math.max(b, g, d), mati = x.mati && d === akhir;
    if (g > b && !mati) return "gagal";
    if ((akhir || Date.parse(x.sejak ?? "") || Infinity) < harus) return "telat";
    return mati ? "mati" : b ? "sehat" : "belum";
}
export const PERLU: readonly KeadaanKerja[] = ["gagal", "telat"];
export const batasJeda = (hariIni: string) => geser(hariIni, JEDA_HARI);
