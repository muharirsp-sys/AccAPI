/*
 * Tujuan: Rute /penilaian (owner Q385-Q394): penilaian kinerja tiap bulan, kuartal, dan tahun, serta ukuran tiap jabatan. `?bagian=`, `?masa=`, dan `?id=` membuka isinya langsung.
 * Caller: menu Penilaian Kinerja, tile Beranda. Guard: layout dashboard (lib/rbac pagePermissions IZIN_KINERJA_SEMUA). Dependensi: FioriScope, Penilaian (klien). Main Functions: PenilaianPage. Side Effects: membaca izin.
 */
import { FioriScope } from "@/components/fiori/Scope";
import { IZIN_KINERJA_SEMUA } from "@/lib/kinerja/aturan";
import { resolveRequestPermissionsH } from "@/lib/rbac/resolve";
import Penilaian from "./Penilaian";

const satu = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
export default async function PenilaianPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const p = await searchParams, { perms } = await resolveRequestPermissionsH();
    return <FioriScope><Penilaian boleh={IZIN_KINERJA_SEMUA.some((k) => perms?.has(k))} awal={{ bagian: satu(p.bagian), masa: satu(p.masa), id: satu(p.id) }} /></FioriScope>;
}
