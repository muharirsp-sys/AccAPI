/*
 * Tujuan: Rute /retur: satu layar dari permintaan retur, SRB, pemeriksaan gudang, sampai nomor retur Accurate (owner Q1077-Q1079, Q106). `?bagian=` memilih bagian awal.
 * Caller: menu Gudang, Beranda, Form Kontrol. Guard: layout dashboard (lib/rbac pagePermissions IZIN_RETUR), API memeriksa ulang.
 * Dependensi: FioriScope, Retur (klien). Main Functions: ReturPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Retur from "./Retur";

export default async function ReturPage({ searchParams }: { searchParams: Promise<{ bagian?: string | string[] }> }) {
    return <FioriScope><Retur awal={String((await searchParams).bagian ?? "")} /></FioriScope>;
}
