/*
 * Tujuan: Rute /program-toko (owner Q1092): kewajiban program tiap toko dan buktinya. `?id=<uuid>` membuka satu program, `?baru=1` membuat.
 * Caller: menu Promo & Klaim, tautan dari Pelanggan 360. Guard: layout dashboard (lib/rbac pagePermissions IZIN_PT_SEMUA); API menyaring per akun.
 * Dependensi: FioriScope, Program (klien). Main Functions: ProgramTokoPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Program from "./Program";

export default async function ProgramTokoPage({ searchParams }: { searchParams: Promise<{ id?: string | string[]; baru?: string | string[] }> }) {
    const { id, baru } = await searchParams;
    return <FioriScope><Program idAwal={typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : null} baruAwal={baru === "1"} /></FioriScope>;
}
