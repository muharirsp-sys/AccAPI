/*
 * Tujuan: Kamus KPI resmi (P0.6; owner Q285-Q287, Q678, Q1163-Q1166): satu tempat untuk arti, rumus, sumber, periode, waktu pembaruan, pengecualian, dan penanggung
 *   jawab tiap indikator. Teksnya menjelaskan hitungan yang benar-benar berjalan di kode, jadi hitungan yang berubah wajib menaikkan `versi` di sini.
 * Caller: lib/kpi/db (pengesahan, terbitan), app/(dashboard)/kamus-kpi, lib/kpi-sales (DEFINISI_KPI). Dependensi: tidak ada.
 * Main Functions: KAMUS, cariDefinisi, statusDefinisi, periksaPengesahan. Side Effects: tidak ada (murni, aman di klien).
 */
export const KELOMPOK = { penjualan: "Penjualan", distribusi: "Distribusi", aktivitas: "Aktivitas", kualitas: "Kualitas bisnis" } as const;
export type Kelompok = keyof typeof KELOMPOK;
/** Penanggung jawab = yang mengesahkan. Nilai uang disahkan Finance (Q285), ukuran lapangan disahkan Sales. */
export const PEMILIK = { finance: "Finance", sales: "Sales Analyst dan SM" } as const;
export type Pemilik = keyof typeof PEMILIK;
export const IZIN_KPI = { lihat: "kpi.lihat", finance: "kpi.sahkan_finance", sales: "kpi.sahkan_sales" } as const;
export const IZIN_KPI_SEMUA: readonly string[] = Object.values(IZIN_KPI);

export type Definisi = { kode: string; nama: string; kelompok: Kelompok; pemilik: Pemilik; arti: string; rumus: string; sumber: string; periode: string; pembaruan: string; pengecualian: string; dipakai: string;
    /** Naik setiap kali rumus, sumber, atau pengecualiannya berubah. */
    versi: number; berlaku: string };

const FAKTUR = "Salinan faktur Accurate (nomor INV)", BARANG = "Rincian barang faktur Accurate, diringkas sepanjang hari", CLOSING = "File closing yang diunggah di Insentif Sales";
const KUNJUNGAN = "Check-in di Form Kontrol", MALAM = "Tiap malam pukul 01.00 sampai 05.00 WITA, sampai kemarin", SIANG = "Tiap beberapa menit. Kinerja Sales dan Beranda Sales termasuk hari ini, Rekonsiliasi KPI sampai kemarin", LANGSUNG = "Saat Sales menyimpan kunjungan";
const SINKRON = "Tiap sinkron Accurate, sampai kemarin";
const BULAN = "Bulan kalender, menurut tanggal faktur", V1 = { versi: 1, berlaku: "2026-12-23" } as const, V2 = { versi: 2, berlaku: "2026-12-24" } as const;

export const KAMUS: readonly Definisi[] = [
    // ── Penjualan ──
    { kode: "bruto", nama: "Penjualan bruto", kelompok: "penjualan", pemilik: "finance", arti: "Nilai barang sebelum potongan apa pun, belum termasuk PPN.", rumus: "Jumlah harga satuan x jumlah barang di tiap baris faktur.",
        sumber: BARANG, periode: BULAN, pembaruan: SIANG, pengecualian: "Barang bonus yang diberi harga lalu dipotong 100% ikut di bruto dan di diskon. Barang berharga nol tidak menambah nilai.", dipakai: "Rekonsiliasi KPI", ...V2 },
    { kode: "diskon", nama: "Diskon", kelompok: "penjualan", pemilik: "finance", arti: "Seluruh potongan yang diberikan di faktur.", rumus: "Penjualan bruto dikurangi penjualan setelah diskon.",
        sumber: BARANG, periode: BULAN, pembaruan: SIANG, pengecualian: "Klaim ke principal dan potongan saat pelunasan tidak termasuk.", dipakai: "Rekonsiliasi KPI", ...V2 },
    { kode: "value", nama: "Value (penjualan setelah diskon)", kelompok: "penjualan", pemilik: "finance", arti: "Nilai faktur Accurate sesudah diskon, sebelum PPN (DPP), belum dikurangi retur.", rumus: "Jumlah DPP faktur pada periode itu.",
        sumber: "Supervisor Review, Laporan Sales, dan Rekonsiliasi KPI: salinan faktur Accurate (nomor INV). Kinerja Sales dan Beranda Sales: rincian barang faktur yang sama, diringkas sepanjang hari.", periode: BULAN, pembaruan: "Salinan faktur: tiap sinkron Accurate. Ringkasan rincian: tiap beberapa menit, termasuk hari ini",
        pengecualian: "Faktur yang rinciannya belum terbaca belum masuk. Di ringkasan rincian, faktur tanpa nama cabang atau tanpa kode pelanggan juga belum masuk; selisih keduanya tampil di Pemeriksaan silang. Faktur yang dihapus di Accurate baru keluar dari hitungan sesudah pemeriksaan berikutnya.", dipakai: "Kinerja Sales, Beranda Sales, Supervisor Review, Laporan Sales, Rekonsiliasi KPI", ...V2 },
    { kode: "nilai_faktur", nama: "Nilai faktur termasuk PPN", kelompok: "penjualan", pemilik: "finance", arti: "Nilai yang ditagihkan ke toko.", rumus: "Value ditambah PPN. PPN = total faktur dikurangi DPP.",
        sumber: FAKTUR, periode: BULAN, pembaruan: SINKRON, pengecualian: "Faktur yang rinciannya belum terbaca tetap masuk total, tetapi dipisahkan karena DPP-nya belum diketahui.", dipakai: "Rekonsiliasi KPI", ...V2 },
    { kode: "bersih", nama: "Penjualan bersih", kelompok: "penjualan", pemilik: "finance", arti: "Nilai faktur sesudah dikurangi retur, keduanya termasuk PPN.", rumus: "Nilai faktur termasuk PPN dikurangi retur.",
        sumber: "Salinan faktur dan retur penjualan Accurate", periode: "Bulan kalender: faktur menurut tanggal faktur, retur menurut tanggal retur", pembaruan: SINKRON,
        pengecualian: "Retur atas faktur bulan lalu mengurangi bulan returnya, bukan bulan fakturnya. DPP retur tidak ada di salinan, jadi penjualan bersih tanpa PPN belum bisa dinilai.", dipakai: "Rekonsiliasi KPI", ...V2 },
    { kode: "realisasi_target", nama: "Realisasi target principal", kelompok: "penjualan", pemilik: "finance", arti: "Pencapaian yang dipakai untuk target principal dan dasar insentif.", rumus: "Jumlah Value di file closing, retur bernilai minus. VINDA, KINO NON FOOD, MIX NON FOOD, dan ABC memakai nilai sebelum potongan; principal lain memakai DPP. Daftarnya mengikuti Setelan Insentif.",
        sumber: CLOSING, periode: "Bulan closing", pembaruan: "Saat file closing diunggah", pengecualian: "Perhitungan insentif tidak diubah oleh kamus ini. Principal tanpa file closing berarti belum tersedia, bukan nol. Di Rekonsiliasi KPI, bulan berjalan dihitung sampai tanggal data faktur, dan principal yang barisnya ditulis Laporan Harian belum dapat dinilai karena baris itu memakai nama supervisor dan selalu DPP.", dipakai: "Insentif Sales, Target vs Realisasi, Rekonsiliasi KPI", ...V1 },
    { kode: "luar_target", nama: "Penjualan di luar target", kelompok: "penjualan", pemilik: "finance", arti: "Bagian Value dari Sales tanpa target dan dari akun kantor.", rumus: "Value total dikurangi Value Sales bertarget.",
        sumber: "Rincian barang faktur Accurate, target bulanan, dan target JKS bulan berjalan", periode: BULAN, pembaruan: SIANG, pengecualian: "Faktur tanpa Sales dihitung sebagai akun kantor. Pencapaian target tetap hanya memakai Sales bertarget. Bulan lalu memakai target yang diunggah untuk bulan itu, bukan JKS sekarang.", dipakai: "Rekonsiliasi KPI", ...V2 },
    { kode: "penerimaan", nama: "Penerimaan kas", kelompok: "penjualan", pemilik: "finance", arti: "Uang yang benar-benar diterima dari toko.", rumus: "Jumlah pembayaran tunai, transfer, dan giro di pelunasan Accurate, dibagi ke principal menurut faktur yang dibayar.",
        sumber: "Penerimaan penjualan Accurate yang dibaca halaman Kasir", periode: "Bulan kalender, menurut tanggal pelunasan", pembaruan: "Tiap hari", pengecualian: "Pelunasan memakai retur atau ayat silang (OTHERS) bukan uang masuk, jadi tidak dihitung. Giro dihitung pada tanggal pelunasannya, bukan tanggal cairnya. Pembayaran bisa berbeda bulan dengan fakturnya. Tersedia sejak 10 Oktober 2026; bila ada tanggal yang belum lengkap dibaca atau cara bayar yang belum dikenal, angkanya belum dapat dinilai.", dipakai: "Kasir dan Incaso, Rekonsiliasi KPI", ...V1 },
    { kode: "pertumbuhan", nama: "Pertumbuhan hari kerja setara", kelompok: "penjualan", pemilik: "sales", arti: "Value bulan ini dibanding bulan sebelumnya pada jumlah hari kerja yang sama.", rumus: "Value sampai hari kerja ke-n bulan ini dibanding Value sampai hari kerja ke-n bulan sebelumnya.",
        sumber: BARANG, periode: "Bulan berjalan dan bulan sebelumnya", pembaruan: SIANG, pengecualian: "Bila bulan sebelumnya lebih pendek, dipakai sebulan penuh. Perbandingan tahun lalu belum tersedia karena ringkasan hanya menyimpan 6 bulan.", dipakai: "Rekonsiliasi KPI", ...V2 },
    { kode: "rata_transaksi", nama: "Rata-rata nilai transaksi", kelompok: "penjualan", pemilik: "sales", arti: "Rata-rata belanja satu toko dalam satu hari transaksi.", rumus: "Value dibagi EC transaksi.",
        sumber: BARANG, periode: BULAN, pembaruan: SIANG, pengecualian: "Tidak dihitung bila EC nol.", dipakai: "Rekonsiliasi KPI", ...V2 },
    // ── Distribusi ──
    { kode: "ao", nama: "AO per principal", kelompok: "distribusi", pemilik: "sales", arti: "Jumlah toko berbeda yang difakturkan bulan ini pada satu principal.", rumus: "Hitung kode pelanggan berbeda yang punya faktur bernilai.",
        sumber: BARANG, periode: BULAN, pembaruan: SIANG, pengecualian: "Toko yang membeli tiga principal dihitung tiga kali bila AO principal dijumlahkan. Retur tidak mengurangi AO.", dipakai: "Rekonsiliasi KPI", ...V2 },
    { kode: "ao_sales", nama: "AO per penugasan Sales", kelompok: "distribusi", pemilik: "sales", arti: "Jumlah toko berbeda yang difakturkan seorang Sales bulan ini. Toko yang membeli dua principal dihitung dua.", rumus: "Hitung kode pelanggan berbeda yang punya faktur bernilai per Sales. Kode pelanggan sudah berbeda untuk tiap divisi. Di Rekonsiliasi KPI angka tiap Sales dijumlahkan.",
        sumber: BARANG, periode: BULAN, pembaruan: SIANG, pengecualian: "Mengikuti Sales di faktur. Toko yang berpindah Sales di tengah bulan dihitung di kedua Sales.", dipakai: "Kinerja Sales, Beranda Sales, Rekonsiliasi KPI", ...V2 },
    { kode: "outlet_unik", nama: "Outlet fisik unik", kelompok: "distribusi", pemilik: "sales", arti: "Jumlah toko fisik yang membeli, apa pun principalnya.", rumus: "Kode pelanggan tanpa akhiran divisi dihitung sekali bila namanya sama di semua divisi.",
        sumber: "Rincian faktur dan master pelanggan Accurate", periode: BULAN, pembaruan: SIANG, pengecualian: "Kode yang namanya berbeda antar divisi, atau tidak ada di master pelanggan, tidak dianggap toko yang pasti dan ditampilkan sebagai perlu diperiksa.", dipakai: "Rekonsiliasi KPI, Peluang", ...V2 },
    { kode: "ia", nama: "IA (item aktif per outlet)", kelompok: "distribusi", pemilik: "sales", arti: "Jumlah barang berbeda yang dibeli tiap toko.", rumus: "Jumlah IA di file closing.",
        sumber: CLOSING, periode: "Bulan closing", pembaruan: "Saat file closing diunggah", pengecualian: "Hanya untuk principal yang file closing-nya diunggah.", dipakai: "Insentif Sales", ...V1 },
    { kode: "item_super", nama: "Item Super", kelompok: "distribusi", pemilik: "sales", arti: "Barang yang membentuk 80% omzet tiap principal, channel, dan Sales.", rumus: "Urutkan barang dari Value terbesar, ambil sampai jumlahnya mencapai 80%. Sales dengan kurang dari 30 transaksi memakai daftar channelnya.",
        sumber: BARANG, periode: "6 bulan penuh terakhir", pembaruan: "Tanggal 1 sampai 5 tiap bulan, atau saat Admin menekan Hitung ulang", pengecualian: "Varian dengan 13 digit awal yang sama digabung. Barang nonaktif ikut membentuk 80% tetapi tidak ditawarkan.", dipakai: "Form Kontrol", ...V2 },
    // ── Aktivitas ──
    { kode: "terjadwal", nama: "Kunjungan terjadwal", kelompok: "aktivitas", pemilik: "sales", arti: "Toko di rute yang seharusnya dikunjungi.", rumus: "Jumlah toko JKS yang jadwalnya jatuh pada tiap hari kerja, sejak Sales pertama kali check-in bulan itu.",
        sumber: "JKS yang dicatat tiap malam", periode: "Bulan kalender, hari kerja saja", pembaruan: MALAM, pengecualian: "Hari yang dikerjakan pengganti dipisahkan dari Sales asalnya. Tanggal sebelum pencatatan harian dimulai memakai JKS sekarang dan ditandai perkiraan.", dipakai: "Kinerja Sales", ...V1 },
    { kode: "terlaksana", nama: "Kunjungan terlaksana", kelompok: "aktivitas", pemilik: "sales", arti: "Toko terjadwal yang benar-benar didatangi.", rumus: "Persen terlaksana = kunjungan terjadwal yang check-in dibagi kunjungan terjadwal.",
        sumber: KUNJUNGAN, periode: "Bulan kalender", pembaruan: LANGSUNG, pengecualian: "Kunjungan di luar jadwal ditampilkan terpisah dan tidak menaikkan persennya. Call Plan di Supervisor Review memakai JKS sekarang tanpa libur dan pengganti, jadi angkanya bisa berbeda.", dipakai: "Kinerja Sales", ...V1 },
    { kode: "kunjungan_order", nama: "Kunjungan menghasilkan order", kelompok: "aktivitas", pemilik: "sales", arti: "Kunjungan yang dicatat Sales menghasilkan order.", rumus: "Konversi = kunjungan berorder dibagi seluruh kunjungan untuk jualan.",
        sumber: KUNJUNGAN, periode: "Bulan kalender", pembaruan: LANGSUNG, pengecualian: "Kunjungan cek outlet NKA tidak masuk pembagi karena tujuannya bukan order.", dipakai: "Kinerja Sales", ...V1 },
    { kode: "order_sumber", nama: "Order ditemukan di sumber resmi", kelompok: "aktivitas", pemilik: "sales", arti: "Order yang dilaporkan Sales dan terbukti ada di sistem.", rumus: "Order yang tercatat di Order Sales, atau ditemukan di Order Principal untuk toko dan principal yang sama, atau sudah difakturkan oleh Sales yang sama untuk toko dan principal itu.",
        sumber: "Order Sales, Order Principal, faktur Accurate", periode: "Sampai 7 hari sesudah kunjungan", pembaruan: LANGSUNG, pengecualian: "Order di sistem principal yang laporannya belum diunggah tampil sebagai belum ditemukan, bukan ditolak.", dipakai: "Kinerja Sales", ...V1 },
    { kode: "order_faktur", nama: "Order menjadi faktur", kelompok: "aktivitas", pemilik: "sales", arti: "Order kunjungan yang sudah difakturkan.", rumus: "Kunjungan berorder yang tokonya difakturkan oleh Sales dan principal yang sama dalam 7 hari, dibagi kunjungan berorder.",
        sumber: "Check-in Form Kontrol dan faktur Accurate", periode: "Sampai 7 hari sesudah kunjungan", pembaruan: SIANG, pengecualian: "Yang belum difakturkan tampil sebagai masih perlu pemeriksaan.", dipakai: "Kinerja Sales", ...V2 },
    { kode: "ec", nama: "EC transaksi", kelompok: "aktivitas", pemilik: "sales", arti: "Jumlah transaksi toko: satu toko pada satu tanggal dihitung satu.", rumus: "Hitung pasangan toko dan tanggal yang punya faktur bernilai.",
        sumber: BARANG, periode: BULAN, pembaruan: SIANG, pengecualian: "Tidak membutuhkan check-in, jadi faktur tanpa kunjungan tetap dihitung. Transaksi yang tokonya tidak didatangi Sales itu dalam 7 hari sebelumnya ditampilkan terpisah, dihitung sejak check-in pertamanya bulan itu.", dipakai: "Kinerja Sales, Beranda Sales, Rekonsiliasi KPI", ...V2 },
    { kode: "ec_harian", nama: "EC di Supervisor Review", kelompok: "aktivitas", pemilik: "sales", arti: "Toko yang order atau difakturkan pada hari itu.", rumus: "Toko berfaktur ditambah toko berorder yang belum difakturkan.",
        sumber: "Check-in Form Kontrol dan faktur Accurate", periode: "Satu tanggal", pembaruan: LANGSUNG, pengecualian: "Berbeda dengan EC transaksi karena memuat order yang belum menjadi faktur. Kedua bagiannya tampil terpisah.", dipakai: "Supervisor Review", ...V1 },
    { kode: "hari_kerja", nama: "Hari kerja", kelompok: "aktivitas", pemilik: "sales", arti: "Hari Sales bekerja menurut kalender perusahaan.", rumus: "Senin sampai Sabtu, dikurangi libur nasional, lalu mengikuti perubahan di Kalender kerja (libur perusahaan atau hari pengganti, untuk semua tim atau satu tim).",
        sumber: "Kalender kerja di Form Kontrol", periode: "Bulan kalender", pembaruan: "Saat Admin mengubah kalender", pengecualian: "Cuti perorangan tidak mengubah kalender tim: rutenya dikerjakan pengganti. Insentif tetap memakai hitungan hari Senin sampai Jumat miliknya sendiri.", dipakai: "Kinerja Sales, Rekonsiliasi KPI", ...V1 },
    { kode: "laju", nama: "Pencapaian", kelompok: "aktivitas", pemilik: "sales", arti: "Hasil Sales dibanding target yang seharusnya sudah tercapai sampai kemarin.", rumus: "Realisasi sampai kemarin dibagi (target x hari kerja sampai kemarin dibagi hari kerja sebulan). Hijau 100% ke atas, kuning 80% sampai kurang dari 100%, merah di bawah 80%.",
        sumber: "Rincian barang faktur Accurate, target bulanan atau target JKS, kalender kerja", periode: "Bulan berjalan", pembaruan: "Tiap beberapa menit, sampai kemarin", pengecualian: "Tanpa target atau tanpa hari kerja statusnya belum dapat dinilai. Faktur hari ini belum ikut karena harinya belum selesai.", dipakai: "Kinerja Sales, Beranda Sales", ...V2 },
    // ── Kualitas ──
    { kode: "retur", nama: "Retur", kelompok: "kualitas", pemilik: "finance", arti: "Nilai barang yang dikembalikan toko, termasuk PPN.", rumus: "Jumlah nilai dokumen retur penjualan bulan itu. Dibagi menurut divisi di nomor returnya; Kinerja Sales memakai retur divisi itu dari toko yang difakturkan Sales itu bulan ini.",
        sumber: "Salinan retur penjualan Accurate", periode: "Bulan kalender, menurut tanggal retur", pembaruan: "Tiap sinkron Accurate", pengecualian: "Retur bonus (RSJ) tidak dihitung. Faktur asal retur tidak tersimpan di salinan, jadi retur lintas bulan tidak bisa dipisahkan otomatis. Retur yang nomornya tidak menyebut divisi mengikuti divisi pelanggannya di Rekonsiliasi KPI dan tidak dihitung di Kinerja Sales.", dipakai: "Kinerja Sales, Rekonsiliasi KPI", ...V1, versi: 2 },
    { kode: "od", nama: "Nota lewat jatuh tempo (OD)", kelompok: "kualitas", pemilik: "finance", arti: "Nota toko yang belum lunas dan sudah lewat jatuh temponya.", rumus: "Hitung nota bersisa yang jatuh temponya sebelum hari ini.",
        sumber: "Salinan faktur Accurate, semua jenis nomor", periode: "Posisi hari ini", pembaruan: "Saat Accurate mengabarkan perubahan, dan tiap pemeriksaan nota pukul 05.00 dan 14.00 WITA", pengecualian: "Pembayaran yang belum diposting ke Accurate belum mengurangi sisa nota. Nota tanpa tanggal jatuh tempo tidak dihitung lewat.", dipakai: "Form Kontrol, Kinerja Sales", ...V1 },
    { kode: "kelengkapan", nama: "Kelengkapan data", kelompok: "kualitas", pemilik: "finance", arti: "Bagian faktur yang rinciannya sudah terbaca dan terhitung.", rumus: "Faktur berincian dibagi seluruh faktur periode itu.",
        sumber: FAKTUR, periode: BULAN, pembaruan: SINKRON, pengecualian: "Data yang belum tersedia tidak dianggap nol.", dipakai: "Rekonsiliasi KPI", ...V2 },
];
export const cariDefinisi = (kode: string) => KAMUS.find((d) => d.kode === kode);

// ── Pengesahan ───────────────────────────────────────────────────────────────
export type Pengesahan = { kode: string; versi: number; keputusan: "disahkan" | "ditolak"; isi: Definisi; catatan: string; nama: string; pada: string };
export type StatusDefinisi = "disahkan" | "ditolak" | "menunggu" | "berubah";
export const LABEL_DEFINISI: Record<StatusDefinisi, string> = { disahkan: "Disetujui", ditolak: "Perlu diperbaiki", menunggu: "Menunggu persetujuan", berubah: "Berubah sejak disetujui" };
/** Yang disahkan adalah isinya, bukan hanya nomornya: teks yang berubah tanpa menaikkan versi tidak lagi dianggap sah. */
const samaIsi = (a: Definisi, b: Definisi) => (Object.keys(a) as (keyof Definisi)[]).every((k) => a[k] === b[k]);
/** `riwayat` = semua putusan definisi itu, lama ke baru; putusan terakhir untuk versi yang berlaku yang menentukan. */
export function statusDefinisi(d: Definisi, riwayat: readonly Pengesahan[]): StatusDefinisi {
    const akhir = riwayat.filter((p) => p.kode === d.kode && p.versi === d.versi).at(-1);
    return !akhir ? "menunggu" : !samaIsi(d, akhir.isi) ? "berubah" : akhir.keputusan;
}
export const CATATAN_MIN = 10;
/** null = boleh disimpan. Izin penanggung jawab lain tidak berlaku untuk definisi ini. */
export function periksaPengesahan(d: Definisi | undefined, p: { versi: number; keputusan: string; catatan: string }, izin: ReadonlySet<string>): { status: number; kode: string; error: string } | null {
    if (!d) return { status: 404, kode: "INDIKATOR_TIDAK_ADA", error: "Indikator ini tidak ada di kamus." };
    if (!izin.has(IZIN_KPI[d.pemilik])) return { status: 403, kode: "FORBIDDEN", error: `Indikator ini disetujui oleh ${PEMILIK[d.pemilik]}.` };
    if (p.versi !== d.versi) return { status: 409, kode: "VERSI_BERUBAH", error: "Definisinya sudah berganti versi. Muat ulang halaman." };
    if (p.keputusan !== "disahkan" && p.keputusan !== "ditolak") return { status: 400, kode: "PUTUSAN_TIDAK_VALID", error: "Pilih setujui atau minta perbaikan." };
    if (p.keputusan === "ditolak" && p.catatan.trim().length < CATATAN_MIN) return { status: 400, kode: "CATATAN_KURANG", error: `Tulis yang perlu diperbaiki (minimal ${CATATAN_MIN} huruf).` };
    return null;
}
