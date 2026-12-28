/*
 * Tujuan: Rute /dana-marketing (owner Q241-Q247): saldo dana titipan principal, sumber dana tiap dokumen, pemindahan, laporan principal, dan pilihan pemakaian. `?bagian=`, `?principal=`, dan `?sumber=` membuka bagian tertentu.
 * Caller: menu Promo & Klaim, tile Beranda, Profil Principal. Guard: layout dashboard (lib/rbac pagePermissions IZIN_DANA_SEMUA); API memeriksa tiap tindakan per akun.
 * Dependensi: FioriScope, DanaMarketing (klien). Main Functions: DanaMarketingPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import DanaMarketing from "./DanaMarketing";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function DanaMarketingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams;
    return <FioriScope><DanaMarketing awal={{ bagian: satu(p.bagian), principal: satu(p.principal), sumber: satu(p.sumber) }} /></FioriScope>;
}
