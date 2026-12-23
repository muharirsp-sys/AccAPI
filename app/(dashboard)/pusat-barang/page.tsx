/*
 * Tujuan: Rute /pusat-barang (P1.2, owner Q94, Q1014): identitas barang, mapping, kemasan, ganti nama, katalog, dan hubungan produk. `?bagian=` memilih bagian awal.
 * Caller: menu Pengaturan. Guard: layout dashboard (lib/rbac pagePermissions IZIN_PB_SEMUA), API memeriksa ulang.
 * Dependensi: FioriScope, PusatBarang (klien). Main Functions: PusatBarangPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import PusatBarang from "./PusatBarang";

export default async function PusatBarangPage({ searchParams }: { searchParams: Promise<{ bagian?: string | string[] }> }) {
    return <FioriScope><PusatBarang awal={String((await searchParams).bagian ?? "")} /></FioriScope>;
}
