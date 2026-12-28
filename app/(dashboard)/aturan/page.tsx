/*
 * Tujuan: Rute /aturan (owner Q824-Q833, Q845-Q852): tugas dari aturan, aturan yang sudah berjalan di aplikasi, dan aturan yang disusun sendiri. `?bagian=` dan `?id=` membuka isinya.
 * Caller: menu Kantor, Halaman Saya, Pusat Persetujuan. Guard: layout dashboard (terbuka untuk semua akun; isinya disaring API). Dependensi: FioriScope, Aturan (klien). Main Functions: AturanPage. Side Effects: membaca izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { IZIN_ATURAN_SEMUA } from "@/lib/aturan/aturan";
import { canAccessPathWithKeys } from "@/lib/rbac";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Aturan from "./Aturan";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function AturanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { perms } = await resolveRequestPermissionsH(), kunci = perms ?? new Set<string>();
    return <FioriScope><Aturan luas={IZIN_ATURAN_SEMUA.some((k) => kunci.has(k))} toko={canAccessPathWithKeys("/pelanggan", kunci)} awal={{ bagian: satu(p.bagian), id: satu(p.id) }} /></FioriScope>;
}
