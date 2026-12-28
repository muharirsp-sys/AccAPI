/*
 * Tujuan: Rute /pemasok (owner Q478-Q491): daftar pemasok, usulan yang menunggu diperiksa, dan pemasok yang mungkin sama. `?bagian=` dan `?id=` membuka isinya langsung.
 * Caller: menu Pemasok, tile Beranda, ../umum. Guard: layout dashboard (lib/rbac pagePermissions IZIN_PEMASOK_SEMUA). Dependensi: FioriScope, Pemasok (klien). Main Functions: PemasokPage. Side Effects: membaca izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { IZIN_PEMASOK_SEMUA } from "@/lib/pemasok/aturan";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Pemasok from "./Pemasok";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function PemasokPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { perms } = await resolveRequestPermissionsH();
    return <FioriScope><Pemasok boleh={IZIN_PEMASOK_SEMUA.some((k) => perms?.has(k))} awal={{ bagian: satu(p.bagian), id: satu(p.id) }} /></FioriScope>;
}
