/*
 * Tujuan: Rute /stok (owner Q168, Q326, Q1064, Q1065): sisa barang yang bisa dipesan, barang kurang, perkiraan penjualan hilang, dan Sales Order lama. `?bagian=` memilih bagian awal, `?barang=` membuka satu barang.
 * Caller: menu Gudang. Guard: layout dashboard (lib/rbac pagePermissions IZIN_STOK_HALAMAN), API memeriksa ulang. Dependensi: FioriScope, Stok (klien). Main Functions: StokPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Stok from "./Stok";

export default async function StokPage({ searchParams }: { searchParams: Promise<{ bagian?: string | string[]; barang?: string | string[] }> }) {
    const q = await searchParams;
    return <FioriScope><Stok awal={String(q.bagian ?? "")} barangAwal={String(q.barang ?? "")} /></FioriScope>;
}
