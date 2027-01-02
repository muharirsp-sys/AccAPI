/*
 * Tujuan: Nilai tetap dan aturan PURE Form Kontrol (alasan tidak order, hari dan minggu JKS, identitas pelanggan, hasil kunjungan, bintang prioritas).
 * Caller: lib/form-kontrol/*, app/api/form-kontrol/*, layar app/(dashboard)/form-kontrol/**, laporan-sales, supervisor-review.
 * Dependensi: tidak ada DB (aman diimpor layar).
 * Main Functions: hariBaku, polaBerlaku, kodeJksUntuk, statusPelanggan, adaHasilKunjungan, belumAdaHasil, tidakDikunjungi, statusBintang.
 * Side Effects: Tidak ada.
 */
export const NO_ORDER_REASONS = [
    { id: "R01", reasonCode: "R01", label: "Stok masih cukup",               category: "stok",    sortOrder: 1,  isActive: true },
    { id: "R02", reasonCode: "R02", label: "SKU belum lengkap",               category: "produk",  sortOrder: 2,  isActive: true },
    { id: "R03", reasonCode: "R03", label: "Produk belum terpajang",          category: "produk",  sortOrder: 3,  isActive: true },
    { id: "R04", reasonCode: "R04", label: "Produk sulit ditemukan konsumen", category: "produk",  sortOrder: 4,  isActive: true },
    { id: "R05", reasonCode: "R05", label: "PIC belum mengenal produk",       category: "relasi",  sortOrder: 5,  isActive: true },
    { id: "R06", reasonCode: "R06", label: "PIC belum percaya",               category: "relasi",  sortOrder: 6,  isActive: true },
    { id: "R07", reasonCode: "R07", label: "Toko masih punya tagihan OD",     category: "tagihan", sortOrder: 7,  isActive: true },
    { id: "R08", reasonCode: "R08", label: "Salesmanship belum kuat",         category: "proses",  sortOrder: 8,  isActive: true },
    { id: "R09", reasonCode: "R09", label: "Negosiasi belum berhasil",        category: "proses",  sortOrder: 9,  isActive: true },
    { id: "R10", reasonCode: "R10", label: "Kunjungan kurang rutin",          category: "proses",  sortOrder: 10, isActive: true },
    { id: "R11", reasonCode: "R11", label: "Toko kurang diperhatikan",        category: "proses",  sortOrder: 11, isActive: true },
    { id: "R12", reasonCode: "R12", label: "SKU terbatas",                    category: "produk",  sortOrder: 12, isActive: true },
    { id: "R13", reasonCode: "R13", label: "Prioritas toko rendah",           category: "proses",  sortOrder: 13, isActive: true },
    { id: "R14", reasonCode: "R14", label: "Lainnya",                         category: "lainnya", sortOrder: 14, isActive: true },
    // S5-2 (owner 8 Okt): toko tutup → foto bukti (check-out) wajib, tanpa merchandising & tanpa order.
    { id: "R15", reasonCode: "R15", label: "Toko tutup",                      category: "kunjungan", sortOrder: 15, isActive: true },
] as const;

export const TOKO_TUTUP_CODE = "R15";
/** Hanya sah bila Accurate menahan order toko itu (owner 26 Des 2026; ./kredit-toko). */
export const TAGIHAN_OD_CODE = "R07";

/**
 * Owner 16 Nov 2026: "Merchandising di form kontrol, non-aktifkan saja dulu, jadi check in, order atau tidak, check out." Wizard Kunjungan
 * melewati langkah Merchandising. true = langkahnya kembali seperti semula (kode dan tabelnya tidak dihapus).
 */
export const MERCHANDISING_AKTIF = false;

/**
 * Alasan nota tidak tertagih (owner 16 Nov 2026; ao_control_daily.tagih_alasan). Kunjungan TIDAK ORDER + tidak tertagih muncul di layar Incaso
 * (Tagihan kunjungan). Toko tutup (R15) otomatis "Toko tutup" tanpa ditanya.
 */
export const ALASAN_TIDAK_TERTAGIH = [
    { kode: "BELUM_ADA_UANG", label: "Toko belum ada uang" },
    { kode: "PEMBAYAR_TIDAK_ADA", label: "Pemilik / yang membayar tidak ada" },
    { kode: "JANJI_BAYAR", label: "Janji bayar di kunjungan berikut" },
    { kode: "NOTA_TIDAK_DIBAWA", label: "Nota / tanda terima tidak dibawa" },
    { kode: "KOMPLAIN_NOTA", label: "Toko komplain / selisih nota" },
    { kode: "TOKO_TUTUP", label: "Toko tutup" },
    { kode: "LAINNYA", label: "Lainnya (tulis di catatan)" },
] as const;
export type AlasanTidakTertagih = (typeof ALASAN_TIDAK_TERTAGIH)[number]["kode"];
export const labelAlasanTagih = (kode: string | null | undefined) => ALASAN_TIDAK_TERTAGIH.find((a) => a.kode === kode)?.label ?? kode ?? "";

/**
 * Alasan kunjungan LUAR RUTE (owner 19 Des 2026): salesman boleh check-in ke toko di luar rute hari itu, tetapi wajib memilih alasannya;
 * "Lainnya" wajib ditulis. Disimpan di kunjungan_luar_rute.alasan / alasan_catatan (0049) dan tampil di Dashboard SPV.
 */
export const ALASAN_LUAR_RUTE = [
    { kode: "TOKO_MINTA", label: "Toko minta dikunjungi / mau order" },
    { kode: "TAGIH_NOTA", label: "Menagih nota" },
    { kode: "SUSULAN", label: "Susulan: toko tutup / tidak sempat di hari rutenya" },
    { kode: "TOKO_POTENSI", label: "Toko baru / toko potensi" },
    { kode: "KOMPLAIN_RETUR", label: "Komplain / retur / tukar barang" },
    { kode: "PERINTAH_ATASAN", label: "Perintah SPV / atasan" },
    { kode: "LAINNYA", label: "Lainnya (tulis alasannya)" },
] as const;
export const CATATAN_ALASAN_MAKS = 200;
/** Kalimat alasan untuk layar: label pilihan, atau tulisan salesman bila "Lainnya"; kosong = baris lama tanpa alasan. */
export function labelAlasanLuarRute(kode: string | null | undefined, catatan?: string | null): string {
    if (!kode) return "";
    const label = ALASAN_LUAR_RUTE.find((a) => a.kode === kode)?.label ?? kode;
    return kode === "LAINNYA" ? (catatan?.trim() || "Lainnya") : catatan?.trim() ? `${label} — ${catatan.trim()}` : label;
}
/** Alasan dari layar -> nilai tersimpan, atau kalimat penolakan. Pilihan wajib; "Lainnya" wajib ditulis (≥ 5 huruf). */
export function periksaAlasanLuarRute(alasan: unknown, catatan: unknown): { alasan: string; catatan: string | null } | { error: string } {
    const kode = ALASAN_LUAR_RUTE.find((a) => a.kode === alasan)?.kode;
    if (!kode) return { error: "Pilih alasan kunjungan luar rute." };
    const teks = typeof catatan === "string" ? catatan.trim().replace(/\s+/g, " ") : "";
    if (teks.length > CATATAN_ALASAN_MAKS) return { error: `Alasan paling panjang ${CATATAN_ALASAN_MAKS} huruf.` };
    if (kode === "LAINNYA" && teks.length < 5) return { error: "Tulis alasan kunjungan luar rute (minimal 5 huruf)." };
    return { alasan: kode, catatan: teks || null };
}

/**
 * Owner 16 Nov 2026: "Salesman tidak boleh input apa pun mundur tanggal." Akun salesman (profil tertaut = `salesCode` di scope) hanya menulis
 * kunjungan bertanggal hari ini WITA menurut SERVER; SPV/SM/Admin tidak dibatasi (koreksi). Kembali = penolakan berkode atau null.
 * Pasangan layar: Rute hari ini sudah membekukan tanggal akun salesman (it05 #1); ini menutup jalan lewat URL/permintaan langsung.
 */
export function galatTanggalSalesman(scope: { salesCode?: string }, tanggal: string, hariIni: string): { status: number; kode: string; error: string } | null {
    if (!scope.salesCode || tanggal === hariIni) return null;
    return { status: 409, kode: "TANGGAL_BUKAN_HARI_INI",
        error: `Salesman hanya boleh mengisi kunjungan hari ini (${hariIni}), bukan ${tanggal || "tanggal kosong"}. Muat ulang Rute hari ini.` };
}

/**
 * #21: status not_order wajib membawa kode alasan aktif (code sudah dipangkas; kosong = null).
 * Kirim ulang baris yang di DB sudah not_order dengan kode sama (Submit AO lama mengirim semua baris) tetap lolos.
 */
export function validateNoOrderReason(
    status: string, code: string | null, activeCodes: readonly string[],
    existing?: { status: string; noOrderReasonCode: string | null } | null,
): string | null {
    if (status !== "not_order") return null;
    if (existing?.status === "not_order" && (existing.noOrderReasonCode ?? null) === code) return null;
    if (!code) return "Alasan tidak order wajib dipilih.";
    if (!activeCodes.includes(code)) return `Kode alasan tidak order "${code}" tidak aktif atau tidak dikenal.`;
    return null;
}

export const HARI_KUNJUNGAN = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"] as const;
/** Kata yang diketik Admin untuk Hapus JKS (owner 14 Nov 2026); diperiksa layar DAN server (app/api/form-kontrol/jks/hapus). */
export const KATA_HAPUS_JKS = "HAPUS";
/** Pola minggu kunjungan luar rute yang dikonfirmasi salesman (CHECK kunjungan_luar_rute_jadwal). */
export const MINGGU_PATTERNS = ["ganjil", "genap", "all"] as const;
/**
 * JKS siklus 4 minggu (Web-LL, owner 13 Nov 2026): toko F1 dikunjungi sekali per siklus = satu minggu m1..m4. F2 = m1+m3 (ganjil) /
 * m2+m4 (genap), F4 dan F8 = all — jadi hanya F1 yang butuh pola baru. Pola yang dikenal unggah JKS = POLA_JKS.
 */
export const MINGGU_SIKLUS = ["m1", "m2", "m3", "m4"] as const;
/**
 * Toko F3 (owner 14 Nov 2026, akun MT Web-LL): dikunjungi TIGA dari empat minggu siklus (mis. M1+M2+M3). Pola = "m" + nomor minggunya.
 * Berlaku pada minggu siklus yang angkanya ada di pola (polaBerlaku).
 */
export const MINGGU_TIGA = ["m123", "m124", "m134", "m234"] as const;
export const POLA_JKS = [...MINGGU_PATTERNS, ...MINGGU_SIKLUS, ...MINGGU_TIGA] as const;
export type PolaJks = (typeof POLA_JKS)[number];

/**
 * Kunci pembanding hari JKS: huruf besar tanpa spasi/tanda ("SENIN", " Senin ", "JUM'AT" → "SENIN"/"JUMAT"). Rute membandingkan kunci,
 * jadi JKS yang sudah tersimpan HURUF BESAR terbaca tanpa unggah ulang. SAMA dengan ekspresi SQL `kunciHariSql` di db.ts.
 */
export const kunciHari = (v: unknown) => String(v ?? "").toUpperCase().replace(/[^A-Z]/g, "");
const HARI_BAKU = new Map<string, string>(HARI_KUNJUNGAN.map((h) => [kunciHari(h), h]));
/**
 * Toko F8 (2× seminggu, owner 13 Nov 2026) punya DUA hari dalam satu baris JKS: tersimpan "Senin, Kamis" (pemisah koma). Kunci hari per
 * bagian; JKS lama (satu hari) = satu kunci. SAMA dengan ekspresi SQL `hariIni` di db.ts (string_to_array per koma).
 */
export const daftarKunciHari = (v: unknown) => String(v ?? "").split(",").map(kunciHari).filter(Boolean);
/** Hari JKS (satu atau beberapa hari) memuat `hari`? */
export const hariCocok = (hariJks: unknown, hari: unknown) => Boolean(kunciHari(hari)) && daftarKunciHari(hariJks).includes(kunciHari(hari));
/**
 * Bentuk baku hari untuk disimpan saat unggah: "" = kosong (boleh, ditandai di Kontrol JKS); null = tidak dikenal (baris ditolak).
 * Kosong diputuskan dari teks mentah ter-trim, bukan dari kunci: "1", "-", "?" berkunci kosong tetapi BUKAN sel kosong → ditolak.
 * Beberapa hari (F8: "Senin, Kamis", "senin+kamis", "Senin dan Kamis") → baku urut Senin..Sabtu dipisah ", "; satu bagian tak dikenal = null.
 */
export function hariBaku(v: unknown): string | null {
    const teks = String(v ?? "").trim();
    if (!teks) return "";
    const bagian = teks.split(/[,;/+&]|\bdan\b/i).map((b) => b.trim()).filter(Boolean);
    const baku = bagian.map((b) => HARI_BAKU.get(kunciHari(b)) ?? null);
    if (baku.length === 0 || baku.includes(null)) return null;
    return HARI_KUNJUNGAN.filter((h) => baku.includes(h)).join(", ");
}

// ponytail: acuan paritas minggu JKS (keputusan owner 12 Okt 2026) — minggu yang memuat Senin 12 Okt 2026 (tanggal WITA) = GENAP, lalu
//   selang-seling terus Senin-ke-Senin; BUKAN nomor minggu ISO (2026 punya 53 minggu ISO: 28 Des 2026 dan 4 Jan 2027 sama-sama ganjil).
//   Plafon: mengganti acuan membalik pola ganjil/genap SEMUA JKS sekaligus — hanya atas keputusan owner.
export const ACUAN_MINGGU_GENAP = "2026-10-12";
const nomorHari = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number); return Date.UTC(y, m - 1, d) / 86_400_000; };
/**
 * Paritas minggu untuk tanggal kalender WITA "YYYY-MM-DD" (tanggal yang dikirim layar, hariIniWita): selisih minggu dari acuan, negatif
 * juga benar. Satu-satunya hitungan paritas — SQL hanya membandingkan pola tersimpan dengan hasil fungsi ini (db.ts polaMinggu).
 */
export function paritasMinggu(ymd: string): "ganjil" | "genap" {
    const minggu = Math.floor((nomorHari(ymd) - nomorHari(ACUAN_MINGGU_GENAP)) / 7);
    return minggu % 2 === 0 ? "genap" : "ganjil";
}

/**
 * Minggu ke berapa dalam siklus 4 minggu JKS (owner 13 Nov 2026: "pakai hitungan minggu per tahun"): m = ((nomor minggu − 1) mod 4) + 1,
 * dengan nomor minggu ISO 2026 — minggu acuan 12 Okt 2026 = minggu ke-42 = m2; 13 Nov 2026 = minggu ke-46 = m2; 16 Nov = m3. Selaras paritas:
 * m1/m3 = ganjil, m2/m4 = genap. ponytail: berjalan TERUS dari acuan seperti paritasMinggu (tidak melompat di tahun 53 minggu ISO: 28 Des 2026
 * = m1, 4 Jan 2027 = m2, bukan dua m1 berturut-turut yang membuat toko F1 dikunjungi dua kali); sejak 2027 nomornya bergeser satu dari
 * nomor minggu ISO. Plafon: mengganti acuan menggeser jadwal F1 SEMUA JKS — hanya atas keputusan owner.
 */
export function mingguSiklus(ymd: string): (typeof MINGGU_SIKLUS)[number] {
    const minggu = Math.floor((nomorHari(ymd) - nomorHari(ACUAN_MINGGU_GENAP)) / 7);
    return MINGGU_SIKLUS[(((minggu + 1) % 4) + 4) % 4];
}

/**
 * Pola minggu JKS yang berlaku pada tanggal itu: all + paritas + minggu siklus + pola tiga minggu yang memuat minggu siklus itu (F3).
 * Satu-satunya sumber untuk SQL (db.ts polaMinggu) dan TS (terjadwalPada).
 */
export const polaBerlaku = (ymd: string): string[] => {
    const siklus = mingguSiklus(ymd);
    return ["all", paritasMinggu(ymd), siklus, ...MINGGU_TIGA.filter((p) => p.includes(siklus.slice(1)))];
};

/**
 * Baris JKS terjadwal pada tanggal WITA `ymd`? Kunci hari (satu atau beberapa hari, F8) + pola minggu huruf kecil ter-trim ∈ polaBerlaku.
 * Saringan TS yang SAMA dengan SQL getTodayRoute (db.ts hariIni/polaMinggu); dipakai luar-rute, Supervisor Review, Kontrol JKS.
 */
export function terjadwalPada(ymd: string) {
    const [y, m, d] = ymd.split("-").map(Number);
    const hari = DAY_TO_HARI[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
    const pola = new Set(polaBerlaku(ymd));
    return (j: { hariKunjungan: string | null; mingguPattern: string | null }) =>
        Boolean(hari) && hariCocok(j.hariKunjungan, hari) && pola.has(String(j.mingguPattern ?? "").trim().toLowerCase());
}

/** Lokasi toko JKS Web-LL yang BUKAN titik lapangan (perkiraan alamat/wilayah) → perlu dicek di lapangan. null = JKS format lama. */
export const lokasiPerkiraan = (lokasiDari: string | null | undefined) => Boolean(lokasiDari?.trim()) && !/^(gps lapangan|titik lapangan)/i.test(lokasiDari!.trim());

/**
 * Kunjungan per bulan bawaan bila berkas tidak menyebut frekuensi: pola × jumlah hari (F8 "Senin, Kamis" + all = 8). ponytail: 4 minggu =
 * sebulan (siklus JKS), bukan 4,3.
 */
export function frekuensiBawaan(pola: string, hari: string | null | undefined): number {
    const perMinggu = Math.max(1, daftarKunciHari(hari).length);
    const minggu = pola === "all" ? 4 : pola === "ganjil" || pola === "genap" ? 2 : (MINGGU_TIGA as readonly string[]).includes(pola) ? 3 : 1;
    return perMinggu * minggu;
}

/** FK-MSM butir 5: kunci nama SPV/SM — trim + huruf besar (" spv a " = "SPV A"); kosong tidak cocok apa pun (pemanggil menjaga). */
export const kunciNama = (v: string | null | undefined) => (v ?? "").trim().toUpperCase();

/**
 * Hierarki Sales (owner 13 Okt 2026): nama SPV/SM di sales_profile WAJIB nama akun aktif ber-role itu, karena cakupan (resolveScope)
 * mencocokkan nama AKUN sesi dengan nama ini. `akun` = nama akun aktif ber-role itu (scope.ts namaAkunPeran, akhiran dibuang, BOLEH ganda).
 * Kosong/null = melepas (null). Tidak ada akun = 400 SPV_/SM_TIDAK_DIKENAL; lebih dari satu akun bernama sama = 409 NAMA_GANDA (cakupan
 * akan bocor ke dua akun). Yang disimpan = ejaan AKUN, bukan ketikan.
 */
export function pilihNamaAkun(nama: unknown, akun: readonly string[], peran: "SPV" | "SM"):
    { nama: string | null } | { galat: { status: number; kode: string; error: string } } {
    if (nama != null && typeof nama !== "string") return { galat: { status: 400, kode: "INPUT_TIDAK_VALID", error: `Nama ${peran} harus teks.` } };
    const teks = typeof nama === "string" ? nama.trim() : "";
    const k = kunciNama(teks);
    if (!k) return { nama: null };
    const cocok = akun.filter((a) => kunciNama(a) === k);
    if (cocok.length === 1) return { nama: cocok[0] };
    return cocok.length === 0
        ? { galat: { status: 400, kode: `${peran}_TIDAK_DIKENAL`, error: `${peran} "${teks}" tidak cocok dengan akun ${peran} aktif mana pun. Pilih dari daftar akun.` } }
        : { galat: { status: 409, kode: "NAMA_GANDA", error: `Ada ${cocok.length} akun ${peran} aktif bernama "${cocok[0]}", jadi timnya akan terlihat oleh semuanya. Ubah nama salah satu akun dulu.` } };
}

// FK-MSM2: kunjungan luar rute.
/**
 * Kode toko JKS yang COCOK (lib/order-cabang cocokKodeRute) dengan pelanggan Accurate `customerNo` — kebalikannya: customerNo itu sendiri dan
 * customerNo tanpa SATU akhiran terakhir ("C-100001-CBA" → ["C-100001-CBA", "C-100001"]). Huruf besar, ter-trim; spasi dalam tidak ditebak.
 * Dipakai server (cari toko di JKS sendiri / salesman lain, kode pendek maupun lengkap) DAN layar Rute (toko pilihan sudah di rute?).
 * Murni (tanpa impor server) supaya aman di klien; lib/form-kontrol/fk-msm2.test.ts membuktikan kesetaraannya dengan cocokKodeRute.
 */
export function kodeJksUntuk(customerNo: string): string[] {
    const c = String(customerNo ?? "").trim().toUpperCase();
    if (!c) return [];
    const i = c.lastIndexOf("-");
    return i > 0 && i < c.length - 1 ? [c, c.slice(0, i)] : [c];
}

/**
 * Status identitas toko rute terhadap pelanggan Accurate (P0.2, owner 21 Des 2026). Dulu toko yang tidak cocok tampil KOSONG tanpa alasan
 * (limit, nota, realisasi, riwayat), jadi Sales/SPV tidak bisa membedakan "belum bertransaksi" dari "belum terdaftar di divisi ini". Produksi
 * 22 Des: 108 dari 1.623 penugasan; seluruh JKS aktif 2.417 baris.
 * `calon` = pelanggan cache yang kodenya cocok dengan kode toko (kodeJksUntuk), dari SEMUA divisi; `aktif` = pelanggan dan divisinya tidak
 * nonaktif. Aturan "cocok" SAMA dengan pelangganCabang (db.ts): tepat satu pelanggan aktif di divisi bernama principal; lebih dari satu = ganda.
 */
export type StatusPelanggan =
    | { status: "cocok" }
    | { status: "ganda" }
    | { status: "nonaktif" }
    | { status: "divisi_lain"; divisi: string[] }
    | { status: "tidak_ada" };
export type CalonPelanggan = { customerNo: string; divisi: string; aktif: boolean };

export function statusPelanggan(calon: readonly CalonPelanggan[], principle: string): StatusPelanggan {
    const p = principle.trim().toUpperCase();
    const di = calon.filter((c) => c.divisi.trim().toUpperCase() === p);
    // Dihitung per BARIS pelanggan, sama dengan pencari db.ts bacaPelangganCabang (customer.customerNo tidak unik di skema): dua baris
    // bernomor sama = ganda, limit/nota/riwayat disembunyikan dan penandanya ikut berkata begitu.
    const aktifDi = di.filter((c) => c.aktif).length;
    if (aktifDi === 1) return { status: "cocok" };
    if (aktifDi > 1) return { status: "ganda" };
    if (di.length > 0) return { status: "nonaktif" };
    const lain = [...new Set(calon.filter((c) => c.aktif).map((c) => c.divisi.trim().toUpperCase()))].sort();
    return lain.length ? { status: "divisi_lain", divisi: lain } : { status: "tidak_ada" };
}

/** Label pendek (penanda kartu) + kalimat penjelasan status yang BUKAN cocok; dipakai layar Rute/Kunjungan dan laporan kesiapan. */
export function keteranganPelanggan(s: StatusPelanggan, principle: string): { label: string; kalimat: string } | null {
    const p = principle.trim().toUpperCase();
    switch (s.status) {
        case "cocok": return null;
        case "ganda": return { label: "Kode ganda", kalimat: `Lebih dari satu pelanggan aktif ${p} cocok dengan kode toko ini, jadi limit, nota, dan riwayat disembunyikan. Laporkan ke Admin Master.` };
        case "nonaktif": return { label: "Nonaktif di Accurate", kalimat: `Pelanggan ${p} untuk toko ini nonaktif di Accurate: limit, nota, riwayat, dan order tidak tersedia. Laporkan ke Admin JKS.` };
        case "divisi_lain": return { label: "Belum di divisi ini", kalimat: `Toko ini belum terdaftar sebagai pelanggan ${p} (terdaftar di ${s.divisi.join(", ")}), jadi limit, nota, dan riwayat belanjanya belum ada. Toko tetap bisa dikunjungi; begitu hasilnya Order, toko langsung didaftarkan ke ${p} di Accurate.` };
        case "tidak_ada": return { label: "Tidak ada di Accurate", kalimat: "Kode toko ini tidak ditemukan sebagai pelanggan aktif di Accurate. Laporkan ke Admin JKS." };
    }
}

/** Status pelanggan dari jawaban API (server lama / nilai tak dikenal = null, kartu seperti semula). */
export function bacaStatusPelanggan(x: unknown): StatusPelanggan | null {
    if (!x || typeof x !== "object") return null;
    const { status, divisi } = x as { status?: unknown; divisi?: unknown };
    if (status === "divisi_lain") return Array.isArray(divisi) && divisi.every((d) => typeof d === "string") ? { status, divisi } : null;
    return status === "cocok" || status === "ganda" || status === "nonaktif" || status === "tidak_ada" ? { status } : null;
}

/**
 * Status karyawan Accurate salesman (P0.2): rute & kunjungan tetap lolos lewat JKS (scope.ts divisiSalesSah), tetapi riwayat beli dan order
 * ditolak 403 (lib/order-cabang cakupanCabang). Produksi 21 Des: 3 Sales nonaktif memegang 889 baris JKS. Bukan "aktif" = ditampilkan.
 */
export type StatusKaryawan = "aktif" | "nonaktif" | "bukan_salesman" | "tanpa_karyawan" | "tidak_terhubung";
export const KALIMAT_KARYAWAN: Record<Exclude<StatusKaryawan, "aktif">, string> = {
    nonaktif: "Karyawan Accurate salesman ini nonaktif: riwayat beli dan order tidak tersedia. Kunjungan tetap bisa dicatat. Hubungi SPV atau Admin User.",
    bukan_salesman: "Karyawan Accurate ini tidak bertanda salesman: riwayat beli dan order tidak tersedia. Hubungi Admin User.",
    tanpa_karyawan: "Kode salesman ini tidak ada di karyawan Accurate: riwayat beli dan order tidak tersedia. Hubungi Admin User.",
    tidak_terhubung: "Salesman ini belum dihubungkan ke karyawan Accurate: riwayat beli dan order tidak tersedia. Hubungi Admin User.",
};

/**
 * P0.3 (owner 21 Des 2026): nota yang diklaim rute beberapa salesman TANPA salesman faktur di antaranya (atau salesman faktur tidak diketahui)
 * tidak dibawa siapa pun sampai Incaso memilih. Dicatat di form SETIAP pengklaim sebagai baris dibuang berpenanda ini, jadi tidak tercetak dan
 * tidak dihitung "dibawa"; Incaso memilih penerimanya dengan Pulihkan (ubahNotaForm, dijaga satu form aktif per tanggal). Dulu nota masuk ke
 * semua form pengklaim (simulasi 22 Des: 25 nota, Rp 90,8 jt, 5 Sales).
 */
export const DIBUANG_REBUTAN = "Sistem: nota rebutan";

/**
 * P0.3 butir 2 (owner 21 Des 2026: aturan (a) ketat): nota yang dibawa salesman tetap DIPEGANG-nya sampai Incaso menandai "kembali"; salesman
 * lain tidak menerimanya. Hanya form SEJAK tanggal ini yang dihitung: form lama (11, 12, 18 Des) tidak pernah ditandai kembali (0 dari 4.995
 * baris), jadi bila ikut dihitung semua notanya terkunci. ponytail: konstanta, bukan setelan; ganti lewat rilis bila Incaso mulai di hari lain.
 */
export const PEMEGANG_LINTAS_HARI_MULAI = "2026-12-23";

type NotaFormRingkas = { fakturId: number; nomor: string; custName: string | null; sisa: number | string; dibuangPada: unknown; dibuangOleh: string | null };
/** Nota rebutan yang BELUM dipilih Incaso (belum aktif di form mana pun tanggal itu) + form pengklaimnya, dari Form Tagihan yang sudah dimuat. */
export function notaRebutanMenunggu<F extends { formId: number; salesCode: string; salesName: string; nota: readonly NotaFormRingkas[] }>(forms: readonly F[]) {
    const aktif = new Set(forms.flatMap((f) => f.nota.filter((n) => !n.dibuangPada).map((n) => n.fakturId)));
    const per = new Map<number, { fakturId: number; nomor: string; custName: string | null; sisa: number; pengklaim: { formId: number; salesCode: string; salesName: string }[] }>();
    for (const f of forms) {
        for (const n of f.nota) {
            if (!n.dibuangPada || n.dibuangOleh !== DIBUANG_REBUTAN || aktif.has(n.fakturId)) continue;
            const x = per.get(n.fakturId) ?? { fakturId: n.fakturId, nomor: n.nomor, custName: n.custName, sisa: Number(n.sisa), pengklaim: [] };
            x.pengklaim.push({ formId: f.formId, salesCode: f.salesCode, salesName: f.salesName });
            per.set(n.fakturId, x);
        }
    }
    return [...per.values()].sort((a, b) => (a.custName ?? "").localeCompare(b.custName ?? "", "id") || a.nomor.localeCompare(b.nomor));
}

export const DAY_TO_HARI: Record<number, string> = {
    1: "Senin",
    2: "Selasa",
    3: "Rabu",
    4: "Kamis",
    5: "Jumat",
    6: "Sabtu",
};

export const MERCHANDISING_ITEMS = [
    { key: "produkJelas", label: "Produk terlihat jelas" },
    { key: "displayRapi", label: "Display rapi" },
    { key: "dibersihkan", label: "Produk dibersihkan" },
    { key: "ditataulang", label: "Ditata ulang" },
    { key: "posisiMudah", label: "Posisi mudah ditemukan konsumen" },
    { key: "semuaSku",    label: "Seluruh SKU terpajang" },
] as const;

/** Prioritas = status "priority" (tidak ada kolom terpisah), jadi bintang hanya untuk toko yang belum punya hasil kunjungan. */
export const adaHasilKunjungan = (status: string) => status === "ordered" || status === "active" || status === "not_order";

type StatusKunjungan = { status: string; checkinAt?: unknown };
/** Sudah check-in, hasilnya belum diisi (sedang dikunjungi, atau ditinggalkan). Check-in menulis "not_visited" dan tidak mengganti "priority". */
export const belumAdaHasil = (r: StatusKunjungan) => Boolean(r.checkinAt) && !adaHasilKunjungan(r.status);
/** "Tidak dikunjungi" = tidak pernah check-in (owner 31 Des 2026). Status "not_visited" saja tidak cukup: check-in juga menulisnya. */
export const tidakDikunjungi = (r: StatusKunjungan) => r.status === "not_visited" && !r.checkinAt;

/** Toggle bintang: prioritas ↔ tidak dikunjungi. Batal bintang BUKAN "tidak order" (owner 8 Okt 2026). Hasil kunjungan tidak disentuh. */
export function statusBintang<S extends string>(status: S): S | "priority" | "not_visited" {
    if (adaHasilKunjungan(status)) return status;
    return status === "priority" ? "not_visited" : "priority";
}
