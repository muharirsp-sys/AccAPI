/*
 * Tujuan: Rute /gaji (owner Q372-Q384, Q395-Q404): gajian tiap bulan, komponen dan nilainya, hak insentif, simulasi, dan pertanyaan slip. `?bagian=`, `?id=`, `?orang=`, dan `?bulan=` membuka isinya langsung.
 * Caller: menu Gaji, tile Beranda. Guard: layout dashboard (lib/rbac pagePermissions IZIN_GAJI_SEMUA). Dependensi: FioriScope, Gaji (klien), lib/gaji/dasar akunGaji. Main Functions: GajiPage. Side Effects: membaca sesi dan izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { akunGaji } from "@/lib/gaji/dasar";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Gaji from "./Gaji";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function GajiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { session, perms } = await resolveRequestPermissionsH(), a = session && perms ? akunGaji(session, perms) : null;
    return <FioriScope><Gaji boleh={{ lihat: a?.lihat ?? false, kelola: a?.kelola ?? false }} awal={{ bagian: satu(p.bagian), id: satu(p.id), orang: satu(p.orang), bulan: satu(p.bulan) }} /></FioriScope>;
}
