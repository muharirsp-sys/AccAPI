/*
 * Tujuan: Rute /rapat (owner Q764-Q773): jadwal, agenda, notulen, dan tugas dari keputusannya. `?bagian=` membuka bagiannya, `&id=` satu rapat.
 * Caller: menu Kantor, Halaman Saya. Guard: layout dashboard (lib/rbac HALAMAN_SEMUA_AKUN); yang terbaca hanya rapat yang diikuti akun ini (API). Dependensi: FioriScope, Rapat (klien). Main Functions: RapatPage. Side Effects: tidak ada.
 */
import { FioriScope } from "@/components/fiori/Scope";
import Rapat from "./Rapat";

export default async function RapatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const { bagian, id } = await searchParams;
    return <FioriScope><Rapat awal={{ bagian: typeof bagian === "string" ? bagian : "", id: typeof id === "string" ? id : undefined }} /></FioriScope>;
}
