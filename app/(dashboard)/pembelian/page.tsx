/*
 * Tujuan: Rute /pembelian (owner Q98-Q101, Q442-Q467): saran beli, pesanan ke principal, harga beli, dan target. `?bagian=` membuka satu bagian, `?divisi=` saran satu divisi, `?id=` satu pesanan.
 * Caller: menu Gudang, tile Beranda, kasus antar bagian. Guard: layout dashboard (lib/rbac pagePermissions IZIN_BELI_SEMUA); API memeriksa tiap bagian per akun.
 * Dependensi: FioriScope, Pembelian (klien). Main Functions: PembelianPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Pembelian from "./Pembelian";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 80) : "");
export default async function PembelianPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const s = await searchParams;
    return <FioriScope><Pembelian bagianAwal={satu(s.bagian)} divisiAwal={satu(s.divisi)} idAwal={satu(s.id)} /></FioriScope>;
}
