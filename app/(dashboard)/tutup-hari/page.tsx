/*
 * Tujuan: Rute /tutup-hari (P0.4 tahap 4B): penutupan harian bertingkat Sales, Kasir, Incaso, Finance, Accounting.
 * Caller: menu Keuangan › Penutupan Hari, tile Beranda, tautan di /kasir. Guard: layout dashboard (pagePermissions, IZIN_TUTUP_HARI).
 * Dependensi: FioriScope, TutupHari (klien). Main Functions: TutupHariPage. Side Effects: Tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import TutupHari from "./TutupHari";

export default async function TutupHariPage({ searchParams }: { searchParams: Promise<{ tanggal?: string | string[] }> }) {
    const { tanggal } = await searchParams;
    return <FioriScope><TutupHari tanggalAwal={typeof tanggal === "string" && /^\d{4}-\d{2}-\d{2}$/.test(tanggal) ? tanggal : null} /></FioriScope>;
}
