/*
 * Tujuan: Rute /pelatihan (owner Q414-Q422, Q428, Q429, Q435, Q436): materi beserta soalnya, siapa yang belum lulus, kemampuan tiap orang, dan rencana pengembangannya. `?bagian=` dan `?id=` membuka isinya langsung.
 * Caller: menu Pelatihan, tile Beranda. Guard: layout dashboard (lib/rbac pagePermissions IZIN_LATIH_SEMUA). Dependensi: FioriScope, Pelatihan (klien). Main Functions: PelatihanPage. Side Effects: membaca izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { IZIN_LATIH_SEMUA } from "@/lib/pelatihan/aturan";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Pelatihan from "./Pelatihan";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function PelatihanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { perms } = await resolveRequestPermissionsH();
    return <FioriScope><Pelatihan boleh={IZIN_LATIH_SEMUA.some((k) => perms?.has(k))} awal={{ bagian: satu(p.bagian), id: satu(p.id) }} /></FioriScope>;
}
