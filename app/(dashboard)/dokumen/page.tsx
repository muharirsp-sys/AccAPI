/*
 * Tujuan: Rute /dokumen (owner Q521, Q541, Q542, Q734-Q742): daftar dokumen perusahaan, masa berlakunya, dan yang menunggu diperiksa. `?bagian=` dan `?id=` membuka isinya langsung.
 * Caller: menu Dokumen, tile Beranda, ../pemasok, ../saya. Guard: layout dashboard (lib/rbac pagePermissions IZIN_DOKUMEN_SEMUA). Dependensi: FioriScope, Dokumen (klien). Main Functions: DokumenPage. Side Effects: membaca izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { IZIN_DOKUMEN_SEMUA } from "@/lib/dokumen/aturan";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Dokumen from "./Dokumen";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function DokumenPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { perms } = await resolveRequestPermissionsH();
    return <FioriScope><Dokumen boleh={IZIN_DOKUMEN_SEMUA.some((k) => perms?.has(k))} awal={{ bagian: satu(p.bagian), id: satu(p.id) }} /></FioriScope>;
}
