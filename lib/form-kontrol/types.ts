import type { StatusNoo } from "./noo-aturan";
import type { StatusPelanggan } from "./constants";

export type AoStatus = "ordered" | "active" | "not_order" | "not_visited" | "priority";
/** m1..m4 = satu minggu dalam siklus 4 minggu JKS Web-LL (toko F1; constants.ts mingguSiklus); m123..m234 = tiga minggu (toko F3). */
export type MingguPattern = "ganjil" | "genap" | "all" | "m1" | "m2" | "m3" | "m4" | "m123" | "m124" | "m134" | "m234";
export type BriefingSession = "pagi" | "sore";

export interface JksMasterRow {
    id: string;
    salesCode: string;
    salesName: string;
    custCode: string;
    custName: string;
    market: string | null;
    alamat: string | null;
    kota: string | null;
    hariKunjungan: string | null;
    mingguPattern: MingguPattern;
    area: string | null;
    rayon: string | null;
    principle: string;
    channel: string;
    visitFrequency: number;
    isActive: boolean;
    /** JKS Web-LL (owner 13 Nov 2026); NULL = JKS berformat lama / kunjungan luar rute. */
    urutan?: number | null;
    kategori?: string | null;
    kelasA?: boolean | null;
    targetToko?: number | null;
    omzetRata?: number | null;
    statusJks?: string | null;
    salesSebelum?: string | null;
    lokasiDari?: string | null;
}

export interface AoControlRow {
    id: string;
    salesCode: string;
    custCode: string;
    principle: string;
    date: string;
    status: AoStatus;
    noOrderReasonCode: string | null;
    noOrderNote: string | null;
    isVisited: boolean | null;
    autoMatched: boolean;
    checkinAt: Date | null;
    checkinPhotoUrl: string | null;
    checkoutAt: Date | null;
    checkoutPhotoUrl: string | null;
}

export interface NoOrderReasonRow {
    id: string;
    reasonCode: string;
    label: string;
    category: string;
    sortOrder: number;
    isActive: boolean;
}

export interface MerchandisingRow {
    id: string;
    salesCode: string;
    custCode: string;
    principle: string;
    date: string;
    produkJelas: boolean;
    displayRapi: boolean;
    dibersihkan: boolean;
    ditataulang: boolean;
    posisiMudah: boolean;
    semuaSku: boolean;
    photoUrl: string | null;
    stepPhotos: Record<string, string> | null;
    note: string | null;
}

export interface TodayRouteRow extends JksMasterRow {
    aoStatus: AoStatus | null;
    noOrderReasonCode: string | null;
    noOrderNote: string | null;
    /** cek_outlet = kunjungan outlet NKA, bukan "tidak order" (0056). */
    tujuan?: string | null;
    isVisited: boolean | null;
    checkinAt: Date | null;
    checkinPhotoUrl: string | null;
    checkoutAt: Date | null;
    checkoutPhotoUrl: string | null;
    monthlyOrderCount: number;
    needsAttention: boolean;
    /** FK-MSM2: kunjungan luar rute (toko tidak di JKS hari itu), bukan baris JKS. */
    luarRute: boolean;
    /** R4: status pengajuan toko baru untuk baris ber-kode NOO (noo_toko.status); null = bukan NOO. Tanpa NIK/KTP/foto/No. HP. */
    nooStatus: StatusNoo | null;
    /** R4: alasan tolak SPV — hanya bila nooStatus = "ditolak". */
    nooAlasanTolak: string | null;
    /** P0.2: status identitas toko terhadap pelanggan Accurate (constants.ts statusPelanggan); null = NOO / tidak terbaca (tidak tampil). */
    statusPelanggan: StatusPelanggan | null;
    /** Titik toko (toko_koordinat) untuk tombol Google Maps (owner 14 Nov 2026); null = belum berkoordinat (peta mencari alamat). */
    lat: number | null;
    lng: number | null;
    /** Realisasi faktur Accurate bulan berjalan s.d. tanggal rute (termasuk PPN) + jumlah faktur (owner 14 Nov 2026; db.ts realisasiBulanToko). */
    realisasiBulan: number | null;
    fakturBulan: number | null;
    /** Limit kredit toko (owner 14 Nov 2026; db.ts limitToko): adaLimit false = tidak diketahui (tidak tampil); limitKredit null = tidak diatur. */
    adaLimit: boolean;
    limitKredit: number | null;
    piutang: number | null;
    /** Order kunjungan tercatat (0043): websales:<id>[,…] | principal; null = belum. */
    orderRef: string | null;
}

export interface VisitDetail {
    store: JksMasterRow;
    ao: AoControlRow | null;
    merch: MerchandisingRow | null;
}

export interface SpvSalesmanSummary {
    salesCode: string;
    salesName: string;
    totalRoute: number;
    ordered: number;
    notOrder: number;
    notVisited: number;
    checkedIn: number;
    checkedOut: number;
    submittedAt: Date | null;
    tindakLanjut: string | null;
}
