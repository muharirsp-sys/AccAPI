/*
 * Tujuan: Rute /persetujuan (owner Q794-Q803, Q1136): pengajuan yang menunggu keputusan akun ini, pertanyaan, riwayat, dan pengganti. `?bagian=` membuka bagiannya langsung.
 * Caller: menu Kantor, tile Beranda. Guard: layout dashboard (lib/rbac HALAMAN_SEMUA_AKUN); isi dan putusannya dijaga API menurut izin tiap bagian. Dependensi: FioriScope, Persetujuan (klien). Main Functions: PersetujuanPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Persetujuan from "./Persetujuan";

export default async function PersetujuanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const { bagian } = await searchParams;
    return <FioriScope><Persetujuan awal={{ bagian: typeof bagian === "string" ? bagian : "" }} /></FioriScope>;
}
