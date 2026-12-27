/*
 * Tujuan: Rute /saya (owner Q356, Q360, Q432, Q433, Q438): absen, pengajuan, tim, pekerjaan yang ditugaskan, data dan dokumen, insentif, dan pengaduan milik akun yang membuka. `?bagian=` membuka bagian tertentu; `&kode=` = aset dari label QR.
 * Caller: menu Karyawan, tile Beranda. Guard: layout dashboard (lib/rbac HALAMAN_SEMUA_AKUN). Dependensi: FioriScope, Saya (klien), lib/hr/dasar akunHr. Main Functions: SayaPage. Side Effects: membaca sesi dan izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { akunHr } from "@/lib/hr/dasar";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Saya from "./Saya";

export default async function SayaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const { bagian, kode } = await searchParams, { session, perms } = await resolveRequestPermissionsH(), a = session && perms ? akunHr(session, perms) : null;
    return <FioriScope><Saya akun={a?.id ?? ""} terimaAduan={a?.aduan ?? false} awal={typeof bagian === "string" ? bagian : ""} kode={typeof kode === "string" && /^AST-\d{4,6}$/i.test(kode) ? kode.toUpperCase() : ""} /></FioriScope>;
}
