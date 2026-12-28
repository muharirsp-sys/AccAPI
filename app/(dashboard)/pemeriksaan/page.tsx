/*
 * Tujuan: Rute /pemeriksaan (owner Q587-Q633): transaksi yang perlu diperiksa, temuan, sampel dan pemeriksaan mendadak, risiko dan kewajiban, laporan, urutan kejadian satu dokumen, dan batas pemeriksaannya. `?bagian=`, `?uji=`, `?id=`, dan `?q=` membuka bagian tertentu.
 * Caller: menu Keuangan, tile Beranda, SuPer AI. Guard: layout dashboard (lib/rbac pagePermissions IZIN_PERIKSA_SEMUA); yang hanya menjawab temuan cuma dibukakan bagian Temuan.
 * Dependensi: FioriScope, Pemeriksaan (klien), lib/periksa/db akunPeriksa. Main Functions: PemeriksaanPage. Side Effects: membaca sesi dan izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { akunPeriksa } from "@/lib/periksa/db";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Pemeriksaan from "./Pemeriksaan";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function PemeriksaanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { session, perms } = await resolveRequestPermissionsH(), a = session && perms ? akunPeriksa(session, perms) : null;
    return <FioriScope><Pemeriksaan sempit={a !== null && !a.lihat} pengatur={a?.atur ?? false} awal={{ bagian: satu(p.bagian), uji: satu(p.uji), id: satu(p.id), q: satu(p.q) }} /></FioriScope>;
}
