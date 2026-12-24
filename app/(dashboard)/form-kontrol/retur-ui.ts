/*
 * Tujuan: Label dan bentuk baris permintaan retur kunjungan di layar. Caller: visit/[custCode]/ReturKunjungan.tsx, tabs/TabTindakLanjut.tsx, PutusanRetur.tsx, app/(dashboard)/retur.
 * Dependensi: components/fiori/core (Tone). Main Functions: STATUS_RETUR. Side Effects: tidak ada.
 */
import type { Tone } from "@/components/fiori/core";

export type BarisRetur = { id: string; salesCode: string; custCode: string; custName: string; principle: string; tanggal: string; kodeBarang: string; namaBarang: string; satuan: string;
    jumlah: number; kondisi: string; keterangan: string | null; batch: string | null; kedaluwarsa: string | null; fotoUrl: string; kandidatFaktur: string[]; status: string;
    jumlahDisetujui: number | null; catatanPutusan: string | null; fakturAsal?: string | null };
export const STATUS_RETUR: Record<string, { tone: Tone; label: string }> = {
    diajukan: { tone: "warn", label: "Menunggu Admin" }, disetujui: { tone: "pos", label: "Disetujui" }, sebagian: { tone: "info", label: "Disetujui sebagian" },
    ditolak: { tone: "neg", label: "Ditolak" }, dibatalkan: { tone: "neu", label: "Dibatalkan" },
};
