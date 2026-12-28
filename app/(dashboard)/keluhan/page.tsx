/*
 * Tujuan: Rute /keluhan (owner Q1080): keluhan toko dari kunjungan Sales dan dari kantor, sampai tokonya menyatakan beres. `?id=<uuid>` membuka satu keluhan, `?baru=1` mencatat.
 * Caller: menu Operasional Sales, tautan dari Kasus Antar Bagian dan Pelanggan 360. Guard: layout dashboard (lib/rbac pagePermissions IZIN_KELUHAN); API menyaring per akun.
 * Dependensi: FioriScope, Keluhan (klien). Main Functions: KeluhanPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Keluhan from "./Keluhan";

export default async function KeluhanPage({ searchParams }: { searchParams: Promise<{ id?: string | string[]; baru?: string | string[] }> }) {
    const { id, baru } = await searchParams;
    return <FioriScope><Keluhan idAwal={typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : null} baruAwal={baru === "1"} /></FioriScope>;
}
