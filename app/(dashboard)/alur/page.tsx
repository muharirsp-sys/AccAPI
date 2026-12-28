/*
 * Tujuan: Rute /alur (owner Q814-Q823, Q849): langkah yang menunggu akun ini, pekerjaan yang diikutinya, alur kerja beserta versinya, dan langkah bersama. `?bagian=` dan `?id=` membuka isinya.
 * Caller: menu Kantor, Halaman Saya, Pusat Persetujuan. Guard: layout dashboard (terbuka untuk semua akun; isinya disaring API). Dependensi: FioriScope, Alur (klien). Main Functions: AlurPage. Side Effects: membaca izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { IZIN_ALUR_SEMUA } from "@/lib/alur/aturan";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Alur from "./Alur";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function AlurPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { perms } = await resolveRequestPermissionsH(), kunci = perms ?? new Set<string>();
    return <FioriScope><Alur luas={IZIN_ALUR_SEMUA.some((k) => kunci.has(k))} awal={{ bagian: satu(p.bagian), id: satu(p.id) }} /></FioriScope>;
}
