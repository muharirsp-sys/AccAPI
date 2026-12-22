/*
 * Tujuan: Rute /giro (P0.4 tahap 4A, owner 22 Des 2026): daftar giro per lembar.
 * Caller: menu Keuangan › Giro, tautan giro di /kasus-kasir. Guard: layout dashboard (pagePermissions, IZIN_KASUS_KASIR).
 * Dependensi: FioriScope, Giro (klien).
 * Main Functions: GiroPage.
 * Side Effects: Tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Giro from "./Giro";

export default async function GiroPage({ searchParams }: { searchParams: Promise<{ kunci?: string | string[]; event?: string | string[] }> }) {
    // Tautan Kasus Kasir memakai id penandaannya: nomor lembar bisa berubah atau dipakai giro lain, id tidak.
    const { kunci, event } = await searchParams;
    return <FioriScope><Giro kunciAwal={typeof event === "string" ? `event:${event}` : typeof kunci === "string" ? kunci : null} /></FioriScope>;
}
