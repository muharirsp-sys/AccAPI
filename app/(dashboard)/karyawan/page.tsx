/*
 * Tujuan: Rute /karyawan (owner Q343-Q371, Q414, Q434, Q440): daftar dan profil karyawan, mencocokkan kode Accurate, susunan, kehadiran, pengajuan, daftar pekerjaan masuk/pindah/keluar, surat, dan pengaturannya. `?bagian=` dan `?id=` membuka bagian atau profil tertentu.
 * Caller: menu Karyawan, tile Beranda. Guard: layout dashboard (lib/rbac pagePermissions IZIN_HR_SEMUA). Dependensi: FioriScope, Karyawan (klien), lib/hr/dasar akunHr. Main Functions: KaryawanPage. Side Effects: membaca sesi dan izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { akunHr } from "@/lib/hr/dasar";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Karyawan from "./Karyawan";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function KaryawanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { session, perms } = await resolveRequestPermissionsH(), a = session && perms ? akunHr(session, perms) : null;
    return <FioriScope><Karyawan boleh={{ lihat: a?.lihat ?? false, kelola: a?.kelola ?? false, jadwal: Boolean(a?.hadir || a?.atur) }} awal={{ bagian: satu(p.bagian), id: satu(p.id) }} /></FioriScope>;
}
