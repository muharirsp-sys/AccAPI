/*
 * Tujuan: Rute /nka (owner Q1154): alur toko NKA per jaringan: kantor pusat, gudang pusat, dan outlet. `?akun=<uuid>` membuka satu jaringan.
 * Caller: menu Pelanggan. Guard: layout dashboard (lib/rbac pagePermissions IZIN_NKA_SEMUA); API menyaring per akun.
 * Dependensi: FioriScope, Nka (klien). Main Functions: NkaPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { ID } from "@/lib/nka/aturan";
import Nka from "./Nka";

export default async function NkaPage({ searchParams }: { searchParams: Promise<{ akun?: string | string[] }> }) {
    const { akun } = await searchParams;
    return <FioriScope><Nka akunAwal={typeof akun === "string" && ID.test(akun) ? akun.toLowerCase() : null} /></FioriScope>;
}
