/*
 * Tujuan: Rute /kasus-kasir (P0.4 tahap 3C, owner 22 Des 2026): daftar kasus selisih Kasir bernomor.
 * Caller: menu Keuangan › Kasus Kasir, tautan nomor kasus di /kasir. Guard: layout dashboard (pagePermissions, IZIN_KASUS_KASIR).
 * Dependensi: FioriScope, KasusKasir (klien).
 * Main Functions: KasusKasirPage.
 * Side Effects: Tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import KasusKasir from "./KasusKasir";

export default async function KasusKasirPage({ searchParams }: { searchParams: Promise<{ nomor?: string | string[] }> }) {
    const { nomor } = await searchParams;
    return <FioriScope><KasusKasir nomorAwal={typeof nomor === "string" ? nomor : null} /></FioriScope>;
}
