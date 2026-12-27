/*
 * Tujuan: Aturan murni Urusan Umum (owner Q468-Q534): izin, tingkat persetujuan pembelian, alur permintaan, pembelian, perbaikan, dan pelepasan aset, stok barang kantor, prioritas kerusakan,
 *   kesiapan kendaraan, pemeriksaan nota BBM, dan pemakaian BBM. Tidak ada yang membeli, membayar, memotong gaji, atau menulis ke Accurate.
 * Caller: lib/rbac, lib/umum/*, lib/pengiriman/db (kesiapan kendaraan), app/api/{umum,saya}, app/(dashboard)/{umum,saya}, db/schema (tipe). Uji: ./aturan.test.ts. Dependensi: lib/hr/aturan (selisihHari, geser).
 * Main Functions: tingkatSetuju, alurMinta, alurBeli, alurRusak, prioritas, kesiapan, periksaBbm, pakaiBbm, saranBeli, uraiSetelan. Side Effects: tidak ada.
 */
import { geser, selisihHari } from "../hr/aturan";

export const IZIN_UMUM = { kelola: "umum.kelola", setuju: "umum.setuju", setujuAtas: "umum.setuju_atas", bayar: "umum.bayar", atur: "umum.atur" } as const;
export const IZIN_UMUM_SEMUA: readonly string[] = Object.values(IZIN_UMUM);
export type HakUmum = { kelola: boolean; setuju: boolean; atas: boolean; bayar: boolean; atur: boolean };

// ---------------------------------------------------------------- permintaan (Q468-Q472, Q477)
export const JENIS_MINTA = { barang: "Barang kantor atau gudang", aset: "Peralatan atau aset", jasa: "Jasa atau perbaikan", lain: "Sewa, langganan, atau lainnya" } as const;
export type JenisMinta = keyof typeof JENIS_MINTA;
export const STATUS_MINTA = { diajukan: "Menunggu petugas umum", dibeli: "Sedang dibelikan", diserahkan: "Sudah diserahkan", selesai: "Selesai", ditolak: "Tidak dipenuhi", batal: "Dibatalkan" } as const;
export type StatusMinta = keyof typeof STATUS_MINTA;
/** `serah` = dipenuhi dari yang sudah ada. Pembelian mengubah statusnya sendiri lewat alurBeli. */
export const LANGKAH_MINTA = { serah: { dari: ["diajukan"], ke: "diserahkan" }, terima: { dari: ["diserahkan"], ke: "selesai" }, tolak: { dari: ["diajukan"], ke: "ditolak" }, batal: { dari: ["diajukan"], ke: "batal" } } as const satisfies Record<string, { dari: readonly StatusMinta[]; ke: StatusMinta }>;
export type LangkahMinta = keyof typeof LANGKAH_MINTA;
/** null = boleh. Petugas boleh menutup serah terima yang tidak ditekan pemohonnya, asal beralasan. */
export function alurMinta(status: StatusMinta, l: LangkahMinta, p: { pemohon: boolean; kelola: boolean }, alasan: string): string | null {
    const x: { dari: readonly StatusMinta[] } = LANGKAH_MINTA[l];
    if (!x.dari.includes(status)) return `Permintaan ini sudah berstatus ${STATUS_MINTA[status].toLowerCase()}. Muat ulang layar.`;
    if (l === "batal") return !p.pemohon && !p.kelola ? "Hanya pemohon atau petugas umum yang bisa membatalkan." : alasan ? null : "Tulis alasan pembatalannya.";
    if (l === "terima") return p.pemohon ? null : !p.kelola ? "Penerimaannya ditekan oleh pemohon." : alasan ? null : "Tulis alasan menutup tanpa konfirmasi pemohon.";
    if (!p.kelola) return "Langkah ini dikerjakan petugas umum.";
    return l === "tolak" && !alasan ? "Tulis alasan tidak memenuhinya." : null;
}

// ---------------------------------------------------------------- persetujuan pembelian (Q473, Q475)
/** `tawar`: di atas nilai `dari` perlu paling sedikit `jumlah` penawaran (Q487). null = tidak diwajibkan. */
export type Setelan = { batas: number | null; batasMendesak: number | null; tawar: { dari: number; jumlah: number } | null; targetHari: Record<Prioritas, number>; cek: ButirCek[]; lokasi: string[] };
export type ButirCek = { nama: string; wajib: boolean };
export const HARI_SERUPA = 14;
export type Serupa = { nomor: string; nilai: number; sebab: "pemohon" | "barang" };
/** Pembelian lain yang belum batal, 14 hari terakhir, dengan pemohon atau barang yang sama. Nilainya dijumlahkan supaya batas tidak terlewati karena dipecah. */
/** `terbatas` = pemasoknya dibatasi, jadi selalu diputuskan yang berwenang untuk nilai besar (Q491). */
export function tingkatSetuju(b: { nilai: number; mendesak: boolean; serupa: readonly Serupa[]; terbatas?: boolean }, s: Pick<Setelan, "batas" | "batasMendesak">): { atas: boolean; dasar: number; batas: number | null } {
    const dasar = b.nilai + b.serupa.reduce((n, x) => n + x.nilai, 0), batas = b.mendesak ? Math.max(s.batas ?? -1, s.batasMendesak ?? -1) : s.batas ?? -1;
    return { atas: b.terbatas === true || batas < 0 || dasar > batas, dasar, batas: batas < 0 ? null : batas };
}
export const STATUS_BELI = { menunggu: "Menunggu persetujuan", disetujui: "Disetujui, belum datang", datang: "Sudah datang", ditolak: "Tidak disetujui", batal: "Dibatalkan" } as const;
export type StatusBeli = keyof typeof STATUS_BELI;
export const LANGKAH_BELI = { setuju: { dari: ["menunggu"], ke: "disetujui" }, tolak: { dari: ["menunggu"], ke: "ditolak" }, batal: { dari: ["menunggu", "disetujui"], ke: "batal" }, datang: { dari: ["disetujui"], ke: "datang" } } as const satisfies Record<string, { dari: readonly StatusBeli[]; ke: StatusBeli }>;
export type LangkahBeli = keyof typeof LANGKAH_BELI;
/** null = boleh. `atas` = hasil tingkatSetuju. `penyusun` = ia yang menyusun atau meminta; menyetujuinya sendiri boleh asal beralasan. */
export function alurBeli(status: StatusBeli, l: LangkahBeli, p: { kelola: boolean; setuju: boolean; setujuAtas: boolean; penyusun: boolean; atas: boolean }, alasan: string): string | null {
    const x: { dari: readonly StatusBeli[] } = LANGKAH_BELI[l];
    if (!x.dari.includes(status)) return `Pembelian ini sudah berstatus ${STATUS_BELI[status].toLowerCase()}. Muat ulang layar.`;
    if (l === "datang") return p.kelola ? null : "Kedatangan dicatat petugas umum.";
    if (l === "batal") return !p.kelola ? "Pembatalan dilakukan petugas umum." : alasan ? null : "Tulis alasan pembatalannya.";
    if (p.atas ? !p.setujuAtas : !p.setuju && !p.setujuAtas) return p.atas ? "Nilainya di atas batas Anda. Pembelian ini diputuskan yang berwenang untuk nilai besar." : "Akun Anda belum diberi izin menyetujui pembelian.";
    return l === "tolak" && !alasan ? "Tulis alasan tidak menyetujuinya." : l === "setuju" && p.penyusun && !alasan ? "Anda yang menyusun atau meminta pembelian ini. Tulis alasannya." : null;
}
/** `pemasokId` diisi server bila pemasoknya terdaftar. Isian selain nama, harga, dan keterangan tidak ada di catatan lama. */
export type Tawaran = { pemasok: string; harga: number; ket: string; pemasokId?: string | null; ongkir?: number; garansi?: string; lama?: string; termin?: string };
/** Yang dibandingkan adalah uang yang keluar, jadi ongkos kirimnya ikut (Q486). */
export const jumlahTawaran = (t: Pick<Tawaran, "harga" | "ongkir">) => t.harga + (t.ongkir ?? 0);
/** Kalimat = belum bisa dipakai. Yang dipilih tidak harus termurah, tetapi alasannya wajib ditulis (Q473, Q484). */
export function periksaTawaran(t: readonly Tawaran[], pilih: number, alasan: string, tawar: Setelan["tawar"] = null): string | null {
    if (!t.length || !t[pilih]) return "Isi paling sedikit satu pemasok, lalu pilih yang dipakai.";
    if (t.some((x) => !x.pemasok || !(x.harga > 0))) return "Lengkapi nama dan harga tiap pemasok.";
    if (new Set(t.map((x) => x.pemasok.toUpperCase())).size !== t.length) return "Ada pemasok yang ditulis dua kali.";
    if (alasan) return null;
    if (tawar && jumlahTawaran(t[pilih]) > tawar.dari && t.length < tawar.jumlah) return `Untuk nilai ini perlu paling sedikit ${tawar.jumlah} penawaran. Tulis alasannya bila tidak bisa.`;
    return jumlahTawaran(t[pilih]) > Math.min(...t.map(jumlahTawaran)) ? "Yang dipilih bukan yang termurah. Tulis alasannya." : null;
}
export const STATUS_GANTI = { diajukan: "Menunggu Finance", dibayar: "Sudah diganti", ditolak: "Tidak diganti" } as const;
export type StatusGanti = keyof typeof STATUS_GANTI;

// ---------------------------------------------------------------- barang kantor (Q492-Q496)
export const JENIS_BARANG = { habis: "Habis pakai", ulang: "Dipakai berulang", suku: "Suku cadang" } as const;
export type JenisBarang = keyof typeof JENIS_BARANG;
export const JENIS_GERAK = { masuk: "Masuk", keluar: "Keluar", kembali: "Dikembalikan", hitung: "Hasil hitung" } as const;
export type JenisGerak = keyof typeof JENIS_GERAK;
export const HARI_PAKAI = 90, HARI_SIAGA = 30, HARI_CATATAN = 14;
/** Saran beli untuk 30 hari ke depan, atau sampai batas paling sedikitnya bila lebih besar. `kurang` 0 = belum perlu. Catatan yang belum 14 hari belum dipakai menghitung pemakaian per hari. Tidak pernah menjadi permintaan sendiri (Q474). */
export function saranBeli(b: { sisa: number; pakai: number; hari: number; minimum: number | null; dipesan: number }): { perHari: number; cukup: number | null; kurang: number } {
    const perHari = b.hari >= HARI_CATATAN ? b.pakai / Math.min(b.hari, HARI_PAKAI) : 0, ada = b.sisa + b.dipesan, perlu = Math.max(perHari * HARI_SIAGA, b.minimum ?? 0);
    const jatuh = b.minimum !== null ? ada < b.minimum : perHari > 0 && ada < perHari * (HARI_SIAGA / 2);
    return { perHari, cukup: perHari > 0 ? Math.floor(Math.max(b.sisa, 0) / perHari) : null, kurang: jatuh ? Math.max(Math.ceil(perlu - ada), 1) : 0 };
}
/** Pemakaian 30 hari terakhir dibanding rata-rata dua bulan sebelumnya. null = belum bisa dibandingkan (Q495). */
export const naikPakai = (kini: number, dua: number): number | null => (dua > 0 ? Math.round((kini / (dua / 2) - 1) * 100) : null);

// ---------------------------------------------------------------- aset (Q497-Q509)
export const KELOMPOK_ASET = { komputer: "Komputer dan laptop", ponsel: "Ponsel dan tablet", printer: "Printer dan mesin kantor", mebel: "Meja, kursi, dan lemari", alat: "Alat gudang dan mesin", ac: "AC dan listrik", kendaraan: "Kendaraan", ban: "Ban kendaraan", bangunan: "Bangunan dan ruangan", lainnya: "Lainnya" } as const;
export type KelompokAset = keyof typeof KELOMPOK_ASET;
export const MILIK = { sendiri: "Milik perusahaan", sewa: "Sewa", titipan: "Titipan principal atau pihak lain" } as const;
export type Milik = keyof typeof MILIK;
export const KONDISI = { baik: "Baik", kurang: "Bisa dipakai, ada kekurangan", rusak: "Rusak", hilang: "Hilang", dilepas: "Sudah dilepas" } as const;
export type Kondisi = keyof typeof KONDISI;
/** Yang masih bisa dipakai orang. */
export const TERPAKAI: readonly Kondisi[] = ["baik", "kurang"];
/** Yang seharusnya ada pemegangnya. Meja, AC, dan bangunan cukup tercatat tempatnya (Q507). */
export const KELOMPOK_PEGANG: readonly KelompokAset[] = ["komputer", "ponsel", "printer", "alat", "kendaraan"];
export const HARI_MENGANGGUR = 30;
export const STATUS_PEGANG = { menunggu: "Menunggu diterima", diterima: "Diterima", ditolak: "Tidak diterima", batal: "Dibatalkan" } as const;
export type StatusPegang = keyof typeof STATUS_PEGANG;
export const CARA_LEPAS = { jual: "Dijual", hibah: "Dihibahkan", buang: "Dibuang", hilang: "Dinyatakan hilang", kembali: "Dikembalikan ke pemiliknya" } as const;
export type CaraLepas = keyof typeof CARA_LEPAS;
export const STATUS_LEPAS = { menunggu: "Menunggu persetujuan", disetujui: "Disetujui, belum dilaksanakan", selesai: "Selesai", ditolak: "Tidak disetujui", batal: "Dibatalkan" } as const;
export type StatusLepas = keyof typeof STATUS_LEPAS;
export const HASIL_HITUNG = { ada: "Ada", pindah: "Ada, di tempat lain", orang: "Ada, dipegang orang lain", seri: "Ada, nomor serinya berbeda", rusak: "Ada, rusak", tiada: "Tidak ditemukan" } as const;
export type HasilHitung = keyof typeof HASIL_HITUNG;
/** Barang yang ditemukan saat menghitung tetapi belum terdaftar. */
export type TemuanHitung = { nama: string; lokasi: string; ket: string; oleh: string };

// ---------------------------------------------------------------- kerusakan dan perbaikan (Q524-Q534)
export const PRIORITAS = { darurat: "Darurat", tinggi: "Didahulukan", biasa: "Biasa" } as const;
export type Prioritas = keyof typeof PRIORITAS;
/** Bahaya selalu didahulukan; pekerjaan yang berhenti menyusul, kecuali ada penggantinya (Q527). */
export const prioritas = (x: { bahaya: boolean; berhenti: boolean; cadangan: boolean }): Prioritas => (x.bahaya ? "darurat" : x.berhenti && !x.cadangan ? "tinggi" : "biasa");
export const STATUS_RUSAK = { dilapor: "Baru dilaporkan", ditangani: "Sedang ditangani", selesai: "Selesai, menunggu pelapor", ditutup: "Selesai", batal: "Dibatalkan" } as const;
export type StatusRusak = keyof typeof STATUS_RUSAK;
export const LANGKAH_RUSAK = { tangani: { dari: ["dilapor"], ke: "ditangani" }, selesai: { dari: ["ditangani"], ke: "selesai" }, setuju: { dari: ["selesai"], ke: "ditutup" }, ulang: { dari: ["selesai"], ke: "ditangani" }, batal: { dari: ["dilapor", "ditangani"], ke: "batal" } } as const satisfies Record<string, { dari: readonly StatusRusak[]; ke: StatusRusak }>;
export type LangkahRusak = keyof typeof LANGKAH_RUSAK;
export function alurRusak(status: StatusRusak, l: LangkahRusak, p: { pelapor: boolean; kelola: boolean }, alasan: string): string | null {
    const x: { dari: readonly StatusRusak[] } = LANGKAH_RUSAK[l];
    if (!x.dari.includes(status)) return `Laporan ini sudah berstatus ${STATUS_RUSAK[status].toLowerCase()}. Muat ulang layar.`;
    if (l === "setuju") return p.pelapor ? null : !p.kelola ? "Hasilnya dipastikan oleh pelapor." : alasan ? null : "Tulis alasan menutup tanpa kepastian pelapor.";
    if (l === "ulang") return !p.pelapor && !p.kelola ? "Hanya pelapor atau petugas umum yang bisa membukanya lagi." : alasan ? null : "Tulis yang masih rusak.";
    if (l === "batal") return !(p.kelola || (p.pelapor && status === "dilapor")) ? "Laporan yang sudah ditangani dibatalkan petugas umum." : alasan ? null : "Tulis alasan pembatalannya.";
    return p.kelola ? null : "Langkah ini dikerjakan petugas umum.";
}
export type RiwayatRusak = { mulai: string; selesai: string | null; berhenti: boolean };
export const HARI_BERULANG = 180, KALI_BERULANG = 3;
/** Berapa kali rusak dalam 180 hari, dan berapa hari tidak bisa dipakai. Hari yang bertumpuk dihitung sekali (Q532). */
export function rusakBerulang(r: readonly RiwayatRusak[], hariIni: string): { kali: number; hari: number; berulang: boolean } {
    const sejak = geser(hariIni, -HARI_BERULANG), baru = r.filter((x) => x.mulai >= sejak), stop = new Set<string>();
    for (const x of r.filter((y) => y.berhenti && (y.selesai ?? hariIni) >= sejak)) for (let t = x.mulai < sejak ? sejak : x.mulai, z = x.selesai ?? hariIni; t <= z; t = geser(t, 1)) stop.add(t);
    return { kali: baru.length, hari: stop.size, berulang: baru.length >= KALI_BERULANG };
}

// ---------------------------------------------------------------- kendaraan (Q510-Q523, Q530)
export const JENIS_CATAT = { cek: "Pemeriksaan", bbm: "Isi BBM", biaya: "Biaya lain", kejadian: "Kejadian" } as const;
export type JenisCatat = keyof typeof JENIS_CATAT;
export const JENIS_BIAYA = ["Parkir", "Tol", "Bongkar muat", "Cuci kendaraan", "Tambal ban", "Lainnya"] as const;
export const CEK_AWAL: readonly ButirCek[] = [{ nama: "Rem", wajib: true }, { nama: "Lampu utama, sein, dan lampu rem", wajib: true }, { nama: "Ban dan ban cadangan", wajib: true }, { nama: "Kemudi", wajib: true }, { nama: "Oli, air radiator, dan minyak rem", wajib: false }, { nama: "Klakson, kaca, dan penghapus kaca", wajib: false }, { nama: "Dongkrak, kunci roda, dan segitiga pengaman", wajib: false }, { nama: "STNK dan surat kendaraan", wajib: true }];
export type HasilCek = { nama: string; wajib: boolean; baik: boolean; ket: string };
/** Kalimat = belum lengkap. Tidak layak bila satu hal yang wajib tidak baik. */
export function uraiCek(v: unknown, butir: readonly ButirCek[]): { hasil: HasilCek[]; layak: boolean } | string {
    const isi = new Map((Array.isArray(v) ? v as Record<string, unknown>[] : []).map((x) => [String(x?.nama ?? ""), x])), hasil: HasilCek[] = [];
    for (const b of butir) {
        const x = isi.get(b.nama), ket = typeof x?.ket === "string" ? x.ket.trim().slice(0, 200) : "";
        if (typeof x?.baik !== "boolean") return `Isi hasil pemeriksaan ${b.nama}.`;
        if (!x.baik && !ket) return `Tulis masalah pada ${b.nama}.`;
        hasil.push({ nama: b.nama, wajib: b.wajib, baik: x.baik, ket });
    }
    return { hasil, layak: hasil.every((h) => h.baik || !h.wajib) };
}
/** null = boleh dipakai. Ditahan sampai petugas umum menyatakannya siap (Q513). */
export function kesiapan(x: { plat: string; kondisi: Kondisi; rusak: string | null; cek: { layak: boolean; tanggal: string; masalah: string } | null }): string | null {
    if (!TERPAKAI.includes(x.kondisi)) return `Kendaraan ${x.plat} tercatat ${KONDISI[x.kondisi].toLowerCase()}.`;
    if (x.cek && !x.cek.layak) return `Kendaraan ${x.plat} tidak layak jalan menurut pemeriksaan terakhir${x.cek.masalah ? `: ${x.cek.masalah}` : ""}. Tunggu petugas umum menyatakannya siap.`;
    return x.rusak ? `Kendaraan ${x.plat} sedang diperbaiki (${x.rusak}).` : null;
}
/** Kalimat = notanya tidak cocok. `sebelum` dan `sesudah` = kilometer catatan terdekat pada kendaraan yang sama. */
export function periksaBbm(b: { liter: number; harga: number; total: number; km: number }, sebelum: number | null, sesudah: number | null): string | null {
    if (!(b.liter > 0 && b.liter <= 500) || !(b.harga > 0) || !(b.total > 0)) return "Isi liter, harga per liter, dan jumlah bayarnya.";
    if (Math.abs(Math.round(b.liter * b.harga) - b.total) > Math.max(100, b.total * 0.005)) return `${b.liter.toLocaleString("id-ID")} liter x Rp ${b.harga.toLocaleString("id-ID")} = Rp ${Math.round(b.liter * b.harga).toLocaleString("id-ID")}, tidak sama dengan jumlah bayarnya.`;
    return periksaKm(b.km, sebelum, sesudah);
}
export function periksaKm(km: number, sebelum: number | null, sesudah: number | null): string | null {
    if (sebelum !== null && km < sebelum) return `Kilometernya lebih kecil dari catatan sebelumnya (${sebelum.toLocaleString("id-ID")}). Bila catatan itu yang salah ketik, minta petugas umum membetulkannya.`;
    return sesudah !== null && km > sesudah ? `Kilometernya lebih besar dari catatan sesudahnya (${sesudah.toLocaleString("id-ID")}).` : null;
}
export type IsiBbm = { id: string; tanggal: string; km: number; liter: number };
export type PakaiBbm = IsiBbm & { jarak: number; perLiter: number; biasa: number | null; periksa: boolean };
export const MIN_BANDING = 4, SIMPANG = 0.3;
/** Kilometer per liter tiap pengisian, dibanding nilai tengah pengisian lain kendaraan itu sendiri. Yang menyimpang lebih dari 30% ditandai untuk diperiksa, bukan disimpulkan (Q518). */
export function pakaiBbm(isi: readonly IsiBbm[]): PakaiBbm[] {
    // Dua pengisian pada kilometer yang sama dihitung sebagai satu isi.
    const urut = [...isi].sort((a, b) => a.km - b.km || a.tanggal.localeCompare(b.tanggal)).reduce<IsiBbm[]>((s, x) => (s.at(-1)?.km === x.km ? [...s.slice(0, -1), { ...x, liter: s.at(-1)!.liter + x.liter }] : [...s, x]), []), r = urut.slice(1).map((x, i) => ({ ...x, jarak: x.km - urut[i].km, perLiter: (x.km - urut[i].km) / x.liter }));
    return r.map((x, i) => {
        const lain = r.filter((_, j) => j !== i).map((y) => y.perLiter).sort((a, b) => a - b), t = lain.length >= MIN_BANDING ? (lain[Math.floor((lain.length - 1) / 2)] + lain[Math.ceil((lain.length - 1) / 2)]) / 2 : null;
        return { ...x, biasa: t, periksa: t !== null && Math.abs(x.perLiter / t - 1) > SIMPANG };
    });
}
/** Kilometer yang ditempuh dari catatan pertama sampai terakhir. null = belum ada dua catatan. */
export const tempuh = (km: readonly number[]): number | null => (km.length > 1 ? Math.max(...km) - Math.min(...km) : null);

// ---------------------------------------------------------------- setelan
export const SETELAN_AWAL: Setelan = { batas: null, batasMendesak: null, tawar: null, targetHari: { darurat: 1, tinggi: 3, biasa: 14 }, cek: [...CEK_AWAL], lokasi: [] };
const uang = (v: unknown) => (v === null || v === undefined || v === "" ? null : typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1e12 ? v : NaN), kata = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
export function uraiSetelan(v: Record<string, unknown>): Setelan | string {
    const batas = uang(v.batas), batasMendesak = uang(v.batasMendesak), w = v.tawar as { dari?: unknown; jumlah?: unknown } | null | undefined, dari = uang(w?.dari), jumlah = uang(w?.jumlah), t = (v.targetHari ?? {}) as Record<string, unknown>, target = (Object.keys(PRIORITAS) as Prioritas[]).map((p) => [p, t[p]] as const);
    if (Number.isNaN(batas) || Number.isNaN(batasMendesak)) return "Batas nilai harus angka bulat, atau kosong.";
    if (batas === null && batasMendesak !== null) return "Isi dulu batas biasa sebelum batas untuk yang mendesak.";
    if (batas !== null && batasMendesak !== null && batasMendesak < batas) return "Batas untuk yang mendesak tidak boleh lebih kecil dari batas biasa.";
    if (Number.isNaN(dari) || Number.isNaN(jumlah) || (dari === null) !== (jumlah === null) || (jumlah !== null && (jumlah < 2 || jumlah > 6))) return "Isi nilai dan jumlah penawarannya, 2 sampai 6 penawaran, atau kosongkan keduanya.";
    if (target.some(([, n]) => typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 90)) return "Target penanganan 1 sampai 90 hari.";
    const cek = (Array.isArray(v.cek) ? v.cek as Record<string, unknown>[] : []).map((x) => ({ nama: kata(x?.nama, 80), wajib: x?.wajib === true })), lokasi = (Array.isArray(v.lokasi) ? v.lokasi : []).map((x) => kata(x, 60));
    if (!cek.length || cek.length > 30 || cek.some((x) => !x.nama) || new Set(cek.map((x) => x.nama.toUpperCase())).size !== cek.length) return "Isi 1 sampai 30 hal yang diperiksa pada kendaraan, tanpa yang sama.";
    if (lokasi.length > 60 || lokasi.some((x) => !x) || new Set(lokasi.map((x) => x.toUpperCase())).size !== lokasi.length) return "Lokasi tidak boleh kosong atau sama.";
    return { batas, batasMendesak, tawar: dari === null || jumlah === null ? null : { dari, jumlah }, targetHari: Object.fromEntries(target) as Setelan["targetHari"], cek, lokasi };
}
/** Lewat target penanganan, dihitung dari hari dilaporkan. */
export const lewatTarget = (r: { mulai: string; prioritas: Prioritas; status: StatusRusak }, s: Pick<Setelan, "targetHari">, hariIni: string) => (r.status === "dilapor" || r.status === "ditangani" ? Math.max(selisihHari(r.mulai, hariIni) - s.targetHari[r.prioritas], 0) : 0);
