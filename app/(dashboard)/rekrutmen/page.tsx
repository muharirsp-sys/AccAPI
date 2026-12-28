/*
 * Tujuan: Rute /rekrutmen (owner Q405-Q413): permintaan karyawan baru, kandidat sampai diterima, uraian jabatan, dan hasil per asal lamaran. `?bagian=`, `?id=`, dan `?kandidat=` membuka isinya langsung.
 * Caller: menu Rekrutmen, tile Beranda. Guard: layout dashboard (lib/rbac pagePermissions IZIN_REKRUT_SEMUA). Dependensi: FioriScope, Rekrutmen (klien). Main Functions: RekrutmenPage. Side Effects: membaca izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import { IZIN_REKRUT } from "@/lib/rekrutmen/aturan";
import Rekrutmen from "./Rekrutmen";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function RekrutmenPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { perms } = await resolveRequestPermissionsH();
    return <FioriScope><Rekrutmen hrd={Boolean(perms?.has(IZIN_REKRUT.kelola) || perms?.has(IZIN_REKRUT.sahkan))} awal={{ bagian: satu(p.bagian), id: satu(p.id), kandidat: satu(p.kandidat) }} /></FioriScope>;
}
