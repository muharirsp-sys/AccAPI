/*
 * Tujuan: Rute /umum (owner Q468-Q534): permintaan dan pembelian, barang kantor, aset, perbaikan, hitung aset, dan pengaturannya. `?bagian=` dan `?id=` membuka isinya langsung.
 * Caller: menu Urusan Umum, tile Beranda, ../saya/Barang. Guard: layout dashboard (lib/rbac pagePermissions IZIN_UMUM_SEMUA). Dependensi: FioriScope, Umum (klien). Main Functions: UmumPage. Side Effects: membaca izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import { IZIN_UMUM_SEMUA } from "@/lib/umum/aturan";
import Umum from "./Umum";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function UmumPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { perms } = await resolveRequestPermissionsH();
    return <FioriScope><Umum boleh={IZIN_UMUM_SEMUA.some((k) => perms?.has(k))} awal={{ bagian: satu(p.bagian), id: satu(p.id) }} /></FioriScope>;
}
