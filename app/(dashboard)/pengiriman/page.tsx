/*
 * Tujuan: Rute /pengiriman (owner Q174-Q190): perjalanan, tindak lanjut nota yang tidak diterima utuh, serah terima nota dan uang COD, kendaraan. `?bagian=` memilih bagian awal.
 * Caller: menu Gudang, Beranda. Guard: layout dashboard (lib/rbac pagePermissions IZIN_PENGIRIMAN), API memeriksa ulang.
 * Dependensi: FioriScope, Pengiriman (klien). Main Functions: PengirimanPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Pengiriman from "./Pengiriman";

export default async function PengirimanPage({ searchParams }: { searchParams: Promise<{ bagian?: string | string[] }> }) {
    return <FioriScope><Pengiriman awal={String((await searchParams).bagian ?? "")} /></FioriScope>;
}
