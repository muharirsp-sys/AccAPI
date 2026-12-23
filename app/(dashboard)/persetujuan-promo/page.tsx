/*
 * Tujuan: Rute /persetujuan-promo (owner Q795A-C): pengajuan promo diperiksa SM lalu Accounting. `?id=<n>` membuka satu pengajuan.
 * Caller: menu Promo & Klaim, ubin Beranda, tautan di Summary. Guard: layout dashboard (pagePermissions, IZIN_LIHAT_PROMO).
 * Dependensi: FioriScope, PersetujuanPromo (klien). Main Functions: PersetujuanPromoPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import PersetujuanPromo from "./PersetujuanPromo";

export default async function PersetujuanPromoPage({ searchParams }: { searchParams: Promise<{ id?: string | string[] }> }) {
    const { id } = await searchParams;
    return <FioriScope><PersetujuanPromo idAwal={typeof id === "string" && /^\d{1,15}$/.test(id) ? Number(id) : null} /></FioriScope>;
}
