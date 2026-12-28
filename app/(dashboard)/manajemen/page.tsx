/*
 * Tujuan: Rute /manajemen (owner Q267-Q284, Q295-Q342): ringkasan pimpinan, laba, perkiraan penjualan, anggaran, keputusan, simulasi, dan batas untung. `?bagian=` membuka satu bagian, `?periode=`, `?tingkat=`, dan `?cari=` satu rincian laba.
 * Caller: menu Keuangan, tile Beranda, SuPer AI. Guard: layout dashboard (lib/rbac pagePermissions IZIN_MANAJEMEN_SEMUA); API menahan laba menurut izin akun.
 * Dependensi: FioriScope, Manajemen (klien), lib/manajemen/db akunManajemen. Main Functions: ManajemenPage. Side Effects: membaca sesi dan izin; petugas anggaran langsung dibukakan bagian Anggaran.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { akunManajemen } from "@/lib/manajemen/db";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Manajemen from "./Manajemen";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function ManajemenPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { session, perms } = await resolveRequestPermissionsH(), a = session && perms ? akunManajemen(session, perms) : null;
    return <FioriScope><Manajemen sempit={a !== null && !a.lihat} awal={{ bagian: satu(p.bagian), periode: satu(p.periode), tingkat: satu(p.tingkat), cari: satu(p.cari) }} /></FioriScope>;
}
