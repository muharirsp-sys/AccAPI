/*
 * Tujuan: Label dan bentuk baris permintaan retur kunjungan di layar. Caller: visit/[custCode]/ReturKunjungan.tsx, tabs/TabTindakLanjut.tsx, PutusanRetur.tsx, app/(dashboard)/retur.
 * Dependensi: components/fiori/core (Tone). Main Functions: STATUS_RETUR, RINGKAS_SISA. Side Effects: tidak ada.
 */
import type { Tone } from "@/components/fiori/core";
import { teksJumlah } from "@/lib/form-kontrol/saran-stok";
import type { HitungRetur } from "@/lib/retur/sisa";

export type BarisRetur = { id: string; salesCode: string; custCode: string; custName: string; principle: string; tanggal: string; kodeBarang: string; namaBarang: string; satuan: string;
    jumlah: number; kondisi: string; keterangan: string | null; batch: string | null; kedaluwarsa: string | null; fotoUrl: string; kandidatFaktur: string[]; status: string;
    jumlahDisetujui: number | null; catatanPutusan: string | null; fakturAsal?: string | null; srbId?: number | null; diputusOleh?: string | null;
    /** Kosong = permintaan sebelum 26 Des 2026. */ hitung?: HitungRetur | null };
export const STATUS_RETUR: Record<string, { tone: Tone; label: string }> = {
    diajukan: { tone: "warn", label: "Menunggu Admin" }, disetujui: { tone: "pos", label: "Disetujui" }, sebagian: { tone: "info", label: "Disetujui sebagian" },
    ditolak: { tone: "neg", label: "Ditolak" }, dibatalkan: { tone: "neu", label: "Dibatalkan" },
};
/** Dasar jumlah yang boleh diretur saat diajukan. Bagian dari sistem sebelum Accurate disebut, karena fakturnya tidak bisa dibuka di Accurate. */
const barisLama = (label: string, n: number | undefined, h: HitungRetur): [string, string][] => (n ? [[`Termasuk ${label} sebelum Accurate`, teksJumlah(n, h.satuan)]] : []);
export const RINGKAS_SISA = (h: HitungRetur): [string, string][] => [["Pernah diambil", teksJumlah(h.diambil, h.satuan)], ...barisLama("diambil", h.lama?.diambil, h), ["Sudah diretur", teksJumlah(h.diretur, h.satuan)], ...barisLama("diretur", h.lama?.diretur, h),
    ["Sedang diajukan", teksJumlah(h.berjalan, h.satuan)], ["Sisa yang boleh diretur", teksJumlah(h.sisa, h.satuan)]];
