/*
 * Tujuan: Rute /perbaikan (owner Q854-Q863): usulan perbaikan dari semua karyawan, penilaiannya, hasilnya, lama tiap tahap, dan laporan bulanan. `?dari=<menu>` langsung membuka isian usulan untuk menu itu; `?bagian=` dan `?id=` membuka isinya.
 * Caller: menu Pribadi, menu profil ("Usulkan perbaikan"), tile Beranda, Halaman Saya. Guard: layout dashboard (terbuka untuk semua akun; bagian penilaian disaring API). Dependensi: FioriScope, Perbaikan (klien), config/workspace-navigation. Main Functions: PerbaikanPage. Side Effects: membaca izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { navigationForPermissions } from "@/config/workspace-navigation";
import { IZIN_PERBAIKAN_SEMUA } from "@/lib/perbaikan/aturan";
import { canAccessPathWithKeys } from "@/lib/rbac";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Perbaikan from "./Perbaikan";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function PerbaikanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { perms } = await resolveRequestPermissionsH(), kunci = perms ?? new Set<string>();
    const menu = [["/", "Beranda"] as const, ...navigationForPermissions((h) => canAccessPathWithKeys(h, kunci)).flatMap((g) => g.items.map((i) => [i.href, i.name] as const))];
    // Halaman terdalam yang cocok, misalnya /orders/123 menjadi Order Masuk.
    const dari = satu(p.dari), cocok = menu.map(([h]) => h).filter((h) => dari === h || (h !== "/" && dari.startsWith(`${h}/`))).sort((a, b) => b.length - a.length)[0] ?? "";
    return <FioriScope><Perbaikan luas={IZIN_PERBAIKAN_SEMUA.some((k) => kunci.has(k))} menu={menu} dari={cocok} usulkan={dari !== ""} awal={{ bagian: satu(p.bagian), id: satu(p.id) }} /></FioriScope>;
}
