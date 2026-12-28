/*
 * Tujuan: Rute /kasus (P1.5, owner Q37-Q53): masalah temuan sistem, dikerjakan divisi penanggung jawabnya. `?id=<n>` membuka satu kasus, `?lihat=atur` pengaturan.
 * Caller: menu Operasional Sales, ubin Beranda. Guard: layout dashboard (pagePermissions, IZIN_KASUS).
 * Dependensi: FioriScope, Kasus (klien). Main Functions: KasusPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Kasus from "./Kasus";

export default async function KasusPage({ searchParams }: { searchParams: Promise<{ id?: string | string[]; lihat?: string | string[] }> }) {
    const { id, lihat } = await searchParams;
    return <FioriScope><Kasus idAwal={typeof id === "string" && /^\d{1,15}$/.test(id) ? Number(id) : null} aturAwal={lihat === "atur"} /></FioriScope>;
}
