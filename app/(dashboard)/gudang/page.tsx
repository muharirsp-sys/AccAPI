/*
 * Tujuan: Rute /gudang (owner Q148-Q173, Q192, Q195): isi gudang. `?bagian=` membuka satu bagian, `?gudang=` gudangnya, `?barang=` riwayat satu barang.
 * Caller: menu Gudang, tile Beranda. Guard: layout dashboard (lib/rbac pagePermissions IZIN_GUDANG_SEMUA); API memeriksa tiap bagian per akun.
 * Dependensi: FioriScope, Gudang (klien). Main Functions: GudangPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Gudang from "./Gudang";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 80) : "");
export default async function GudangPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const s = await searchParams;
    return <FioriScope><Gudang bagianAwal={satu(s.bagian)} gudangAwal={satu(s.gudang)} barangAwal={satu(s.barang)} /></FioriScope>;
}
