/*
 * Tujuan: Rute /profil-principal (owner Q248-Q258): daftar principal, profil dua belas bagian, perbandingan, ringkasan tiap jabatan, dan kesepakatan. `?code=` membuka satu principal, `?bagian=` satu bagian.
 * Caller: menu Promo & Klaim, tile Beranda, SuPer AI. Guard: layout dashboard (lib/rbac pagePermissions IZIN_PROFIL_SEMUA); API menahan harga beli, untung, dan utang menurut izin akun.
 * Dependensi: FioriScope, ProfilPrincipal (klien). Main Functions: ProfilPrincipalPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import ProfilPrincipal from "./ProfilPrincipal";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function ProfilPrincipalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams;
    return <FioriScope><ProfilPrincipal awal={{ bagian: satu(p.bagian), code: satu(p.code) }} /></FioriScope>;
}
